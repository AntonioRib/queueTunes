targetScope = 'resourceGroup'

import { hostingConfig } from './modules/hosting.bicep'
import { monitoringConfig } from './modules/monitoring.bicep'
import { identityConfig } from './modules/deployment-identity.bicep'

@description('Existing production resource names and nonsecret settings.')
param hosting hostingConfig

@description('Existing monitoring configuration, including the external workspace ID.')
param monitoring monitoringConfig

@description('Existing GitHub deployment identity and role assignment names.')
param deploymentIdentity identityConfig

@description('Opt-in frontend adoption. Keep false until unsupported deployment-policy what-if deltas are resolved.')
param adoptFrontend bool = false

@description('none: baseline only; records: DNS zone/records; bindings: also validated custom domains.')
@allowed([
  'none'
  'records'
  'bindings'
])
param domainStage string = 'none'

param domainName string = 'queuetun.es'

@description('Azure-generated apex ownership token. Supply after the validation flow generates it.')
param apexValidationToken string = ''

module host './modules/hosting.bicep' = {
  name: 'queuetunes-hosting'
  params: {
    config: hosting
    adoptFrontend: adoptFrontend
  }
}

module monitor './modules/monitoring.bicep' = {
  name: 'queuetunes-monitoring'
  params: {
    config: monitoring
    backendName: hosting.backendName
  }
  dependsOn: [
    host
  ]
}

module identity './modules/deployment-identity.bicep' = {
  name: 'queuetunes-deployment-identity'
  params: {
    config: deploymentIdentity
    backendName: hosting.backendName
  }
  dependsOn: [
    host
  ]
}

module domain './modules/domain.bicep' = if (domainStage != 'none') {
  name: 'queuetunes-domain'
  params: {
    domainName: domainName
    frontendName: hosting.frontendName
    frontendHostname: host.outputs.frontendHostname
    phase: domainStage == 'bindings'
      ? { stage: 'bindings', validationToken: apexValidationToken }
      : { stage: 'records', validationToken: apexValidationToken }
  }
}

output frontendResourceId string = host.outputs.frontendResourceId
output frontendHostname string = host.outputs.frontendHostname
output backendHostname string = host.outputs.backendHostname
output deploymentIdentityClientId string = identity.outputs.clientId
output nameServers array = domainStage != 'none' ? domain!.outputs.nameServers : []
