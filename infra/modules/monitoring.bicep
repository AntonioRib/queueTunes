@export()
type monitoringConfig = {
  insightsName: string
  actionGroupName: string
  location: string
  workspaceResourceId: string
}

param config monitoringConfig

resource insights 'Microsoft.Insights/components@2020-02-02' = {
  name: config.insightsName
  location: config.location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    Flow_Type: 'Redfield'
    Request_Source: 'IbizaWebAppExtensionCreate'
    WorkspaceResourceId: config.workspaceResourceId
    RetentionInDays: 90
    IngestionMode: 'LogAnalytics'
    DisableIpMasking: false
    publicNetworkAccessForIngestion: 'Enabled'
    publicNetworkAccessForQuery: 'Enabled'
  }
}

resource smartDetection 'Microsoft.Insights/actionGroups@2023-01-01' = {
  name: config.actionGroupName
  location: 'global'
  properties: {
    groupShortName: 'SmartDetect'
    enabled: true
    armRoleReceivers: [
      {
        name: 'Monitoring Contributor'
        roleId: '749f88d5-cbae-40b8-bcfc-e573ddc772fa'
        useCommonAlertSchema: true
      }
      {
        name: 'Monitoring Reader'
        roleId: '43d0d8ad-25c7-4714-9337-8ba259a9fe05'
        useCommonAlertSchema: true
      }
    ]
  }
}
