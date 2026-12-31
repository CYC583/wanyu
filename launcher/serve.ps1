# Windows launcher. Uses only the PowerShell and .NET that ship with Windows; nothing to install.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = [IO.Path]::GetFullPath([IO.Path]::Combine($here, '..', 'dist'))
if (-not [IO.File]::Exists([IO.Path]::Combine($root, 'index.html'))) { Write-Host 'Please unzip the whole folder first.'; exit 1 }
$headers = @{}
foreach ($l in [IO.File]::ReadAllLines([IO.Path]::Combine($here, 'headers.txt'))) { $i = $l.IndexOf(':'); if ($i -gt 0) { $headers[$l.Substring(0, $i)] = $l.Substring($i + 1).Trim() } }
$types = @{ '.html'='text/html; charset=utf-8'; '.js'='text/javascript'; '.mjs'='text/javascript'; '.css'='text/css'; '.json'='application/json'; '.wasm'='application/wasm'; '.webp'='image/webp'; '.jpg'='image/jpeg'; '.png'='image/png'; '.svg'='image/svg+xml'; '.woff2'='font/woff2'; '.woff'='font/woff' }
$listener = $null
foreach ($port in 5188..5207) {
  try { $try = New-Object Net.HttpListener; $try.Prefixes.Add("http://localhost:$port/"); $try.Start(); $listener = $try; break } catch { }
}
if (-not $listener) { Write-Host 'No free port.'; exit 1 }
$url = "http://localhost:$port/"
Write-Host ''; Write-Host "  Wanyu is running: $url"; Write-Host '  Close this window to stop.'; Write-Host ''
$work = {
  param($ctx, $root, $headers, $types)
  $res = $ctx.Response
  try {
    foreach ($k in $headers.Keys) { $res.Headers[$k] = $headers[$k] }
    $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
    if ($path.EndsWith('/')) { $path += 'index.html' }
    $file = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $path.TrimStart('/', '\')))
    $method = $ctx.Request.HttpMethod
    if ($method -ne 'GET' -and $method -ne 'HEAD') { $res.StatusCode = 405 }
    elseif (-not $file.StartsWith($root + [IO.Path]::DirectorySeparatorChar) -or -not [IO.File]::Exists($file)) { $res.StatusCode = 404 }
    else {
      $t = $types[[IO.Path]::GetExtension($file).ToLowerInvariant()]
      if (-not $t) { $t = 'application/octet-stream' }
      $res.ContentType = $t
      $s = [IO.File]::Open($file, 'Open', 'Read', 'Read')
      try { $res.ContentLength64 = $s.Length; if ($method -eq 'GET') { $s.CopyTo($res.OutputStream, 262144) } } finally { $s.Dispose() }
    }
  } catch { try { $res.StatusCode = 404 } catch { } }
  finally { try { $res.Close() } catch { try { $res.Abort() } catch { } } }
}
$pool = [Management.Automation.Runspaces.RunspaceFactory]::CreateRunspacePool(1, 8)
$pool.Open()
if (-not $env:NO_OPEN) {
  try { Start-Process 'chrome.exe' $url } catch { try { Start-Process 'msedge.exe' $url } catch { Start-Process $url } }
}
$jobs = New-Object Collections.ArrayList
while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $ps = [PowerShell]::Create(); $ps.RunspacePool = $pool
  [void]$ps.AddScript($work).AddArgument($ctx).AddArgument($root).AddArgument($headers).AddArgument($types)
  [void]$jobs.Add(@{ ps = $ps; h = $ps.BeginInvoke() })
  foreach ($j in @($jobs)) { if ($j.h.IsCompleted) { $j.ps.Dispose(); $jobs.Remove($j) } }
}
