<#
.SYNOPSIS
  Creates the IST Agile Portal database and fills in its starting data.

.DESCRIPTION
  Runs scripts\01-create-database.sql to 04-starting-data.sql in order, with Windows
  authentication. Needs no extra tools: it uses the SqlClient that comes with Windows PowerShell.

.EXAMPLE
  .\deploy.ps1                                  # .\SQLEXPRESS on this PC
  .\deploy.ps1 -Server "db01\SQL2022"           # another server
  .\deploy.ps1 -Recreate                        # drops the database first (all its data is lost)
#>
param(
  [string] $Server = '.\SQLEXPRESS',
  [string] $Database = 'ISTAgilePortal',
  [switch] $Recreate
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
if ($hasTables) {
  Write-Host "$Database already has its tables: nothing else to do. Use -Recreate to start again."
  return
}

foreach ($name in '02-schema.sql', '03-reference-data.sql', '04-starting-data.sql') {
  Write-Host $name
  Invoke-SqlBatches $target (Get-Content (Join-Path $scripts $name) -Raw -Encoding UTF8)
}
Write-Host "Done: $Database on $Server."
