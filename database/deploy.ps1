<#
.SYNOPSIS
  Creates the IST Agile Portal database and fills in its starting data.

.DESCRIPTION
  Runs scripts\01-create-database.sql to 04-starting-data.sql in order, with Windows
  authentication. A database that already has its tables gets only scripts\upgrade\*.sql (each
  additive and safe to run again), in name order. Needs no extra tools: it uses the SqlClient that comes with Windows PowerShell.

.EXAMPLE
  .\deploy.ps1                                  # .\SQLEXPRESS on this PC
  .\deploy.ps1 -Server "db01\SQL2022"           # another server
  .\deploy.ps1 -Recreate                        # drops the database first (all its data is lost)
  .\deploy.ps1 -TestData                        # a new database with the test data, for testing
  .\deploy.ps1 -TestData -Recreate              # the same, replacing the database (all its data is lost)

  -TestData runs scripts\test-data\05-test-data.sql in place of 04-starting-data.sql: people,
  projects and tasks to test with, which can then be corrected in the site. Only for a new
  database. To start clean instead, run .\deploy.ps1 -Recreate.
#>
param(
  [string] $Server = '.\SQLEXPRESS',
  [string] $Database = 'ISTAgilePortal',
  [switch] $Recreate,
  [switch] $TestData
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Data

function Invoke-SqlBatches([string] $connectionString, [string] $sql) {
  $connection = New-Object System.Data.SqlClient.SqlConnection $connectionString
  $connection.Open()
  try {
    # A line holding only GO ends a batch, as in sqlcmd and SSMS.
    foreach ($batch in [regex]::Split($sql, '^\s*GO\s*$', 'Multiline, IgnoreCase')) {
      if ($batch.Trim() -eq '') { continue }
      $command = $connection.CreateCommand()
      $command.CommandText = $batch
      $command.CommandTimeout = 300
      [void] $command.ExecuteNonQuery()
    }
  } finally {
    $connection.Dispose()
  }
}

$master = "Server=$Server;Database=master;Integrated Security=True;TrustServerCertificate=True"
$target = "Server=$Server;Database=$Database;Integrated Security=True;TrustServerCertificate=True"
$scripts = Join-Path $PSScriptRoot 'scripts'

if ($Recreate) {
  Write-Host "Dropping $Database on $Server..."
  Invoke-SqlBatches $master "IF DB_ID(N'$Database') IS NOT NULL BEGIN ALTER DATABASE [$Database] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [$Database]; END"
}

$create = (Get-Content (Join-Path $scripts '01-create-database.sql') -Raw -Encoding UTF8) -replace 'ISTAgilePortal', $Database
Write-Host "01-create-database.sql"
Invoke-SqlBatches $master $create

$exists = New-Object System.Data.SqlClient.SqlConnection $target
$exists.Open()
$check = $exists.CreateCommand()
$check.CommandText = "SELECT COUNT(*) FROM sys.tables WHERE name = 'Users'"
$hasTables = [int] $check.ExecuteScalar() -gt 0
$exists.Dispose()
if ($hasTables -and $TestData) {
  # Test data never goes into a database that may already hold real work.
  throw "$Database already has its tables: -TestData only fills a new database. Add -Recreate to replace it (all its data is lost)."
}
if ($hasTables) {
  # An existing database gets only the upgrade scripts: each is additive and safe to run again.
  $upgrades = Join-Path $scripts 'upgrade'
  if (Test-Path $upgrades) {
    foreach ($file in Get-ChildItem $upgrades -Filter '*.sql' | Sort-Object Name) {
      Write-Host "upgrade\$($file.Name)"
      Invoke-SqlBatches $target (Get-Content $file.FullName -Raw -Encoding UTF8)
    }
  }
  Write-Host "$Database already had its tables: upgrades applied. Use -Recreate to start again."
  return
}

$data = if ($TestData) { 'test-data\05-test-data.sql' } else { '04-starting-data.sql' }
foreach ($name in '02-schema.sql', '03-reference-data.sql', $data) {
  Write-Host $name
  Invoke-SqlBatches $target (Get-Content (Join-Path $scripts $name) -Raw -Encoding UTF8)
}
if ($TestData) {
  Write-Host "Done: $Database on $Server, with the test data."
} else {
  Write-Host "Done: $Database on $Server."
}
