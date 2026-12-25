@export()
type hostingConfig = {
  planName: string
  backendName: string
  backendLocation: string
  backendRuntime: string
  frontendName: string
  frontendLocation: string
  repositoryUrl: string
}

param config hostingConfig
param adoptFrontend bool = false

resource plan 'Microsoft.Web/serverfarms@2024-11-01' = {
  name: config.planName
  location: config.backendLocation
  kind: 'linux'
  sku: {
    name: 'F1'
    tier: 'Free'
    capacity: 1
  }
  properties: {
    reserved: true
    perSiteScaling: false
    maximumElasticWorkerCount: 1
    zoneRedundant: false
  }
}

resource backend 'Microsoft.Web/sites@2024-11-01' = {
  name: config.backendName
  location: config.backendLocation
  kind: 'app,linux'
  tags: {
    'hidden-link: /app-insights-resource-id': resourceId('microsoft.insights/components', config.backendName)
  }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    clientAffinityEnabled: false
    publicNetworkAccess: 'Enabled'
    // App settings/connection strings are deliberately not submitted by this template.
    siteConfig: {
      linuxFxVersion: config.backendRuntime
      alwaysOn: false
      ftpsState: 'FtpsOnly'
      minTlsVersion: '1.2'
      http20Enabled: false
      appCommandLine: ''
      numberOfWorkers: 1
      acrUseManagedIdentityCreds: false
      netFrameworkVersion: 'v4.0'
      localMySqlEnabled: false
    }
  }
}

resource currentFrontend 'Microsoft.Web/staticSites@2024-11-01' existing = {
  name: config.frontendName
}

resource frontend 'Microsoft.Web/staticSites@2024-11-01' = if (adoptFrontend) {
  name: config.frontendName
  location: config.frontendLocation
  sku: {
    name: 'Free'
    tier: 'Free'
  }
  properties: {
    repositoryUrl: config.repositoryUrl
    branch: 'main'
    provider: 'GitHub'
    allowConfigFileUpdates: true
    stagingEnvironmentPolicy: 'Enabled'
    enterpriseGradeCdnStatus: 'Disabled'
  }
}

output frontendResourceId string = currentFrontend.id
output frontendHostname string = currentFrontend.properties.defaultHostname
output backendHostname string = backend.properties.defaultHostName
