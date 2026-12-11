# Prints the best LAN IPv4 address for phone access (Wi-Fi/Ethernet, not VPN).
$ErrorActionPreference = 'SilentlyContinue'

$virtualPattern = 'VPN|Tunnel|Xray|WireGuard|OpenVPN|Tailscale|ZeroTier|Virtual|VMware|Hyper-V|WSL|Loopback|Bluetooth|vEthernet|Docker|TAP|TUN|Radmin|Hamachi'
$adapters = Get-NetAdapter |
  Where-Object {
    $_.Status -eq 'Up' -and
    $_.Name -notmatch $virtualPattern -and
    $_.InterfaceDescription -notmatch $virtualPattern
  }

$profiles = @{}
foreach ($profile in (Get-NetConnectionProfile)) {
  $profiles[$profile.InterfaceIndex] = $profile
}

$metrics = @{}
foreach ($entry in (Get-NetIPInterface -AddressFamily IPv4)) {
  $metrics[$entry.InterfaceIndex] = $entry.InterfaceMetric
}

$candidates = @()
foreach ($adapter in $adapters) {
  $address = Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $adapter.InterfaceIndex |
    Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' } |
    Select-Object -First 1
  if (-not $address) { continue }

  $label = "$($adapter.Name) $($adapter.InterfaceDescription)"
  $profile = $profiles[$adapter.InterfaceIndex]
  $metric = 9999
  if ($metrics.ContainsKey($adapter.InterfaceIndex)) { $metric = $metrics[$adapter.InterfaceIndex] }

  $candidates += [pscustomobject]@{
    IP       = $address.IPAddress
    Wifi     = [bool]($label -match 'Wi-?Fi|Wireless|WLAN')
    Internet = [bool]($profile -and $profile.IPv4Connectivity -eq 'Internet')
    Dhcp     = [bool]($address.PrefixOrigin -eq 'Dhcp')
    Metric   = $metric
  }
}

$best = $candidates |
  Sort-Object @{ Expression = 'Internet'; Descending = $true }, `
              @{ Expression = 'Wifi'; Descending = $true }, `
              @{ Expression = 'Dhcp'; Descending = $true }, `
              @{ Expression = 'Metric'; Descending = $false } |
  Select-Object -First 1

if ($best) { Write-Output $best.IP }
