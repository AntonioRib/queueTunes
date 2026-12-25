using './main.bicep'

// Compile-only example. Supply existing resource values in production.local.bicepparam.
param hosting = {
  planName: '<app-service-plan>'
  backendName: '<backend-app>'
  backendLocation: 'germanywestcentral'
  backendRuntime: 'NODE|18-lts'
  frontendName: '<static-web-app>'
  frontendLocation: 'westeurope'
  repositoryUrl: 'https://github.com/AntonioRib/queueTunes'
}

param monitoring = {
  insightsName: '<application-insights>'
  actionGroupName: '<action-group>'
  location: 'germanywestcentral'
  workspaceResourceId: '<workspace-resource-id>'
}

param deploymentIdentity = {
  name: '<managed-identity>'
  location: 'germanywestcentral'
  federationName: '<federated-credential>'
  roleAssignmentName: '<role-assignment-guid>'
  principalId: '<principal-id>'
}
