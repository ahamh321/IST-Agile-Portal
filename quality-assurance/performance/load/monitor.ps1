<#
  Samples CPU and memory of the API process (the one listening on -Port), SQL Server and the load
  generator (node) about once a second while a load test runs, and writes a CSV (invariant
  number format). CPU is a share of the whole machine (all cores).

  powershell -File monitor.ps1 -Port 5310 -Seconds 300 -Out cpu.csv
#>
param(
  [int] $Port = 5310,
  [int] $Seconds = 60,
  [string] $Out = 'monitor.csv'
)
$inv = [Globalization.CultureInfo]::InvariantCulture
$apiPid = (Get-NetTCPConnection -LocalPort $Port -State Listen | Select-Object -First 1).OwningProcess
$sqlPid = (Get-Process sqlservr | Select-Object -First 1).Id
$cores = [Environment]::ProcessorCount
"time,api_cpu_pct,api_ws_mb,api_threads,sql_cpu_pct,sql_ws_mb,client_cpu_pct,machine_cpu_pct" | Set-Content -Path $Out -Encoding ascii

function Cpu-Of($ids) { $sum = 0.0; foreach ($id in @($ids)) { if ($id) { $p = Get-Process -Id $id -ErrorAction SilentlyContinue; if ($p) { $sum += $p.TotalProcessorTime.TotalSeconds } } }; $sum }
# Windows PowerShell 5.1's Get-Process has no CommandLine, so find the load generator through CIM.
function Client-Ids { (Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*load-test.mjs*' }).ProcessId }
# sqlservr runs as a service account, so its TotalProcessorTime is unreadable without elevation:
# SQL Server and the whole machine come from performance counters (one call, sampled over 1 s).
function Counters {
  $c = Get-Counter '\Processor(_Total)\% Processor Time', '\Process(sqlservr)\% Processor Time' -ErrorAction SilentlyContinue
  $m = ($c.CounterSamples | Where-Object { $_.Path -like '*processor(_total)*' }).CookedValue
  $q = ($c.CounterSamples | Where-Object { $_.Path -like '*process(sqlservr)*' }).CookedValue
  @{ machine = [double]$m; sql = [double]$q / $cores }
}

$prev = @{ api = Cpu-Of $apiPid; client = Cpu-Of (Client-Ids); at = Get-Date }
$end = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $end) {
  $counters = Counters
  $now = Get-Date
  $api = Get-Process -Id $apiPid
  $sql = Get-Process -Id $sqlPid
  $cur = @{ api = $api.TotalProcessorTime.TotalSeconds; client = Cpu-Of (Client-Ids) }
  $elapsed = ($now - $prev.at).TotalSeconds
  $pct = { param($a, $b) [math]::Max(0, ($a - $b) / $elapsed / $cores * 100) }
  $line = [string]::Format($inv, "{0},{1:F1},{2:F0},{3},{4:F1},{5:F0},{6:F1},{7:F1}", $now.ToString('HH:mm:ss'),
    (& $pct $cur.api $prev.api), ($api.WorkingSet64 / 1MB), $api.Threads.Count, $counters.sql, ($sql.WorkingSet64 / 1MB),
    (& $pct $cur.client $prev.client), $counters.machine)
  Add-Content -Path $Out -Value $line -Encoding ascii
  $prev = @{ api = $cur.api; client = $cur.client; at = $now }
}
