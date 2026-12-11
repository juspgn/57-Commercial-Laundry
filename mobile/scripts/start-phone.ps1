# Starts Expo for a real phone (Expo Go) and points the app at the API running on this PC.
#
# iPhone over a USB cable (default):
#   1. On the iPhone: Settings > Personal Hotspot > turn on "Allow Others to Join".
#   2. Plug the iPhone into this PC and tap "Trust" on the phone.
#   Windows then gets a 172.20.10.x address over the cable, and the phone reaches this PC there.
#   Windows needs Apple's USB drivers for this: install "Apple Devices" from the Microsoft Store.
#
# This PC's Windows Mobile Hotspot (Settings > Network > Mobile hotspot) with the iPhone joined to it
#   is found automatically too (the PC is 192.168.137.1 on that network).
# Phone and PC on the same Wi-Fi instead:  start-phone.ps1 -Wifi
# A specific address:                      start-phone.ps1 -Ip 192.168.1.20
#
# Expo Go only opens projects when the SAME free Expo account is signed in on both sides:
#   run "npx expo login" once on this PC, and sign in to the Expo Go app on the phone.
# In the Expo terminal, do not press "s" (that switches to development-build mode, which this app does not use).
#
# Start the API first (npm run dev:demo, or dev:api) - it listens on all network interfaces.
param(
  [switch]$Wifi,
  [string]$Ip,
  [int]$Port = 8082,
  [int]$ApiPort = 4000,
  [int]$WaitSeconds = 900
)
$ErrorActionPreference = 'Stop'
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')

function Get-UsbHotspotIp {
  # iPhone Personal Hotspot always uses 172.20.10.0/28; the phone itself is 172.20.10.1.
  Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -like '172.20.10.*' -and $_.IPAddress -ne '172.20.10.1' } |
    Select-Object -First 1 -ExpandProperty IPAddress
}

function Get-PcHotspotIp {
  # Windows Mobile Hotspot always gives this PC 192.168.137.1.
  Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -eq '192.168.137.1' } |
    Select-Object -First 1 -ExpandProperty IPAddress
}

function Get-PhoneLinkIp {
  $usb = Get-UsbHotspotIp
  if ($usb) { return $usb }
  return Get-PcHotspotIp
}

function Get-WifiIp {
  Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.InterfaceAlias -like 'Wi-Fi*' -and $_.IPAddress -notlike '169.254.*' } |
    Select-Object -First 1 -ExpandProperty IPAddress
}

if (-not $Ip) {
  if ($Wifi) {
    $Ip = Get-WifiIp
    if (-not $Ip) { throw 'This PC has no Wi-Fi address. Connect to Wi-Fi or pass -Ip.' }
  } else {
    $Ip = Get-PhoneLinkIp
    if (-not $Ip) {
      Write-Host ''
      Write-Host 'Waiting for the iPhone on the USB cable (or this PC''s Mobile Hotspot)...' -ForegroundColor Yellow
      Write-Host '  - iPhone: Settings > Personal Hotspot > Allow Others to Join (on)'
      Write-Host '  - Plug in the cable and tap "Trust This Computer" on the iPhone'
      Write-Host '  - Windows needs the "Apple Devices" app (Microsoft Store) for the USB driver'
      Write-Host '  (Ctrl+C to cancel)'
      $deadline = (Get-Date).AddSeconds($WaitSeconds)
      while (-not $Ip -and (Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 3
        $Ip = Get-PhoneLinkIp
      }
      if (-not $Ip) { throw 'No iPhone USB connection found. Check the steps above, or run with -Wifi.' }
    }
  }
}

$apiUrl = "http://${Ip}:$ApiPort/api/v1"
Write-Host ''
Write-Host "Phone will use this PC at $Ip" -ForegroundColor Green
try {
  Invoke-WebRequest -Uri "$apiUrl/health" -UseBasicParsing -TimeoutSec 5 | Out-Null
  Write-Host "API is answering at $apiUrl" -ForegroundColor Green
} catch {
  Write-Host "Warning: no API at $apiUrl yet. Start it with: npm run dev:demo" -ForegroundColor Yellow
}

$env:EXPO_PUBLIC_API_URL = $apiUrl
$env:REACT_NATIVE_PACKAGER_HOSTNAME = $Ip   # the address put in the QR code
$env:EXPO_NO_TELEMETRY = '1'
Set-Location (Join-Path $PSScriptRoot '..')
Write-Host 'Scan the QR code below with the iPhone Camera app; it opens in Expo Go.' -ForegroundColor Green
Write-Host ''
# --clear: EXPO_PUBLIC_* values are baked into the bundle, so drop bundles built with another address
npx expo start --go --port $Port --clear
