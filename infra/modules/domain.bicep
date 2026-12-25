param domainName string
param frontendName string
param frontendHostname string
@discriminator('stage')
type domainPhase = {
  stage: 'records'
  validationToken: string?
} | {
  stage: 'bindings'
  @minLength(1)
  validationToken: string
}

param phase domainPhase = {
  stage: 'records'
}

var apexValidationToken = phase.?validationToken ?? ''

resource frontend 'Microsoft.Web/staticSites@2024-11-01' existing = {
  name: frontendName
}

resource zone 'Microsoft.Network/dnsZones@2018-05-01' = {
  name: domainName
  location: 'global'
  properties: {
    zoneType: 'Public'
  }
}

resource apex 'Microsoft.Network/dnsZones/A@2018-05-01' = {
  parent: zone
  name: '@'
  properties: {
    TTL: 300
    targetResource: {
      id: frontend.id
    }
  }
}

resource www 'Microsoft.Network/dnsZones/CNAME@2018-05-01' = {
  parent: zone
  name: 'www'
  properties: {
    TTL: 300
    CNAMERecord: {
      cname: frontendHostname
    }
  }
}

resource validation 'Microsoft.Network/dnsZones/TXT@2018-05-01' = if (!empty(apexValidationToken)) {
  parent: zone
  name: '@'
  properties: {
    TTL: 300
    TXTRecords: [
      {
        value: [
          apexValidationToken
        ]
      }
    ]
  }
}

resource apexBinding 'Microsoft.Web/staticSites/customDomains@2024-11-01' = if (phase.stage == 'bindings') {
  parent: frontend
  name: domainName
  properties: {
    validationMethod: 'dns-txt-token'
  }
  dependsOn: [
    apex
    validation
  ]
}

resource wwwBinding 'Microsoft.Web/staticSites/customDomains@2024-11-01' = if (phase.stage == 'bindings') {
  parent: frontend
  name: 'www.${domainName}'
  properties: {
    validationMethod: 'cname-delegation'
  }
  dependsOn: [
    www
  ]
}

output nameServers array = zone.properties.nameServers
