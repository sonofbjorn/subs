param budgetName string = 'subs-monthly-budget'
param amount int = 50
param alertEmail string
@description('First day of the budget period, in yyyy-MM-dd format.')
param startDate string = utcNow('yyyy-MM-01')

var endDate = dateTimeAdd(startDate, 'P1Y')

resource budget 'Microsoft.Consumption/budgets@2023-11-01' = {
  name: budgetName
  properties: {
    category: 'Cost'
    amount: amount
    timeGrain: 'Monthly'
    timePeriod: {
      startDate: startDate
      endDate: endDate
    }
    notifications: {
      actualGreaterThan80Percent: {
        enabled: true
        operator: 'GreaterThan'
        threshold: 80
        contactEmails: [alertEmail]
      }
      forecastedGreaterThan100Percent: {
        enabled: true
        operator: 'GreaterThan'
        threshold: 100
        contactEmails: [alertEmail]
      }
    }
  }
}
