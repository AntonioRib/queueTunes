@export()
type identityConfig = {
  name: string
  location: string
  federationName: string
  roleAssignmentName: string
  principalId: string
}

param config identityConfig
param backendName string

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: config.name
  location: config.location
}

resource federation 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = {
  parent: identity
  name: config.federationName
  properties: {
    issuer: 'https://token.actions.githubusercontent.com'
    subject: 'repo:AntonioRib/queueTunes:environment:Production'
    audiences: [
      'api://AzureADTokenExchange'
    ]
  }
}

resource backend 'Microsoft.Web/sites@2024-11-01' existing = {
  name: backendName
}

resource deploymentAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: config.roleAssignmentName
  scope: backend
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'de139f84-1756-47ae-9be6-808fbbe84772')
    // Adoption preserves the existing principal, not a new role-assignment identity.
    principalId: config.principalId
    principalType: 'ServicePrincipal'
  }
}

output clientId string = identity.properties.clientId
