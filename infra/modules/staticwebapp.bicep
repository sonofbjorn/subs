param location string
param namePrefix string
param environment string
param functionAppId string
param tags object = {}

var staticSiteName = '${namePrefix}-web-${environment}'

resource staticSite 'Microsoft.Web/staticSites@2023-12-01' = {
  name: staticSiteName
  location: location
  tags: tags
  sku: {
    name: 'Standard'
    tier: 'Standard'
  }
  properties: {
    allowConfigFileUpdates: true
    stagingEnvironmentPolicy: 'Enabled'
  }
}

resource linkedBackend 'Microsoft.Web/staticSites/linkedBackends@2023-12-01' = {
  parent: staticSite
  name: 'api'
  properties: {
    backendResourceId: functionAppId
    region: location
  }
}

output name string = staticSite.name
output defaultHostname string = staticSite.properties.defaultHostname
