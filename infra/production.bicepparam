using './main.bicep'

param hosting = {
  planName: 'ASP-QueueTunes-a799'
  backendName: 'QueueTunesBackend'
  backendLocation: 'germanywestcentral'
  backendRuntime: 'NODE|18-lts'
  frontendName: 'QueueTunesFrontend'
  frontendLocation: 'westeurope'
  repositoryUrl: 'https://github.com/AntonioRib/queueTunes'
}

param monitoring = {
  insightsName: 'QueueTunesBackend'
  actionGroupName: 'Application Insights Smart Detection'
  location: 'germanywestcentral'
  workspaceResourceId: '/subscriptions/407f211a-fa56-41c4-a33c-f5e783117bf7/resourceGroups/DefaultResourceGroup-DEWC/providers/Microsoft.OperationalInsights/workspaces/DefaultWorkspace-407f211a-fa56-41c4-a33c-f5e783117bf7-DEWC'
}

param deploymentIdentity = {
  name: 'QueueTunesBacken-id-92dc'
  location: 'germanywestcentral'
  federationName: 'AntonioRib-queueTunes-a406'
  roleAssignmentName: '8f366e7a-a41e-4dcc-92bd-0ad68cd9e885'
  principalId: 'b35713e8-b2a2-46e4-8da8-3ee625eba248'
}
