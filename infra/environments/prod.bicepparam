using '../main.bicep'

param environment = 'prod'
param namePrefix = 'subs'
param sqlAdminLogin = 'subsadmin'
param sqlAdminPassword = readEnvironmentVariable('SQL_ADMIN_PASSWORD')
param migrateKey = readEnvironmentVariable('MIGRATE_KEY')
param alertEmail = readEnvironmentVariable('ALERT_EMAIL', 'ops@example.com')
param budgetAmount = 100
