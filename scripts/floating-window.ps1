param(
  [Parameter(Mandatory = $true)][string]$Url,
  [int]$Width = 400,
  [int]$Height = 340,
  [long]$KeepHandle = 0
)

$ErrorActionPreference = "Stop"
$log = Join-Path $env:TEMP "opencode-office-floating.log"

function Write-Log([string]$message) {
  try {
    Add-Content -Path $log -Value ("{0} {1}" -f (Get-Date -Format "HH:mm:ss"), $message) -Encoding UTF8
  } catch {
    # logging must never break launching
  }
}

try {
  Add-Type -AssemblyName System.Windows.Forms
  if (-not ("OfficeWindowApi" -as [type])) {
    Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class OfficeWindowApi {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool IsWindow(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

  [DllImport("user32.dll")]
  public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

  [DllImport("user32.dll")]
  public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

  public static long[] FindVisibleWindows(string titlePart) {
    var result = new List<long>();
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;
      var sb = new StringBuilder(512);
      GetWindowText(hWnd, sb, sb.Capacity);
      if (sb.ToString().IndexOf(titlePart, StringComparison.OrdinalIgnoreCase) >= 0) {
        result.Add(hWnd.ToInt64());
      }
      return true;
    }, IntPtr.Zero);
    return result.ToArray();
  }
}
"@
  }

  if ($KeepHandle -ne 0) {
    # Keeper mode: Chrome can drop WS_EX_TOPMOST when it activates or reloads its
    # window, so re-assert "always on top" until the window is closed.
    $kept = [IntPtr]$KeepHandle
    $topmost = [IntPtr](-1)
    while ([OfficeWindowApi]::IsWindow($kept)) {
      $ex = [OfficeWindowApi]::GetWindowLong($kept, -20)
      if (($ex -band 0x8) -eq 0) {
        [void][OfficeWindowApi]::SetWindowPos($kept, $topmost, 0, 0, 0, 0, 0x0013)
      }
      Start-Sleep -Milliseconds 700
    }
    exit 0
  }

  $windowTitle = "OpenCode Office - Floating"
  $browserRoots = @()
  if ($env:ProgramFiles) { $browserRoots += $env:ProgramFiles }
  if (${env:ProgramFiles(x86)}) { $browserRoots += ${env:ProgramFiles(x86)} }
  if ($env:LOCALAPPDATA) { $browserRoots += $env:LOCALAPPDATA }
  $relativePaths = @(
    "Google\Chrome\Application\chrome.exe",
    "Microsoft\Edge\Application\msedge.exe"
  )
  $candidates = @()
  foreach ($root in $browserRoots) {
    foreach ($relative in $relativePaths) {
      $candidates += (Join-Path $root $relative)
    }
  }
  $browser = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  if (-not $browser) {
    throw "Chrome or Edge was not found"
  }

  $profileDir = Join-Path $env:TEMP "opencode-office-floating"
  New-Item -ItemType Directory -Force -Path $profileDir | Out-Null

  $before = New-Object 'System.Collections.Generic.HashSet[long]'
  foreach ($handle in [OfficeWindowApi]::FindVisibleWindows($windowTitle)) {
    [void]$before.Add($handle)
  }

  $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $x = [Math]::Max($area.Left, $area.Right - $Width - 14)
  $y = [Math]::Max($area.Top, $area.Bottom - $Height - 14)

  $quotedProfileDir = '"' + $profileDir + '"'
  $argList = @(
    "--app=$Url",
    "--window-size=$Width,$Height",
    "--window-position=$x,$y",
    "--user-data-dir=$quotedProfileDir",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-session-crashed-bubble",
    "--disable-features=Translate",
    "--hide-crash-restore-bubble"
  )

  Start-Process -FilePath $browser -ArgumentList $argList | Out-Null
  Write-Log ("launched {0} url={1} target={2},{3} size={4}x{5}" -f $browser, $Url, $x, $y, $Width, $Height)

  $target = [IntPtr]::Zero
  for ($i = 0; $i -lt 80; $i++) {
    Start-Sleep -Milliseconds 150
    foreach ($handle in [OfficeWindowApi]::FindVisibleWindows($windowTitle)) {
      if (-not $before.Contains($handle)) {
        $target = [IntPtr]$handle
        break
      }
    }
    if ($target -ne [IntPtr]::Zero) { break }
  }

  if ($target -eq [IntPtr]::Zero) {
    Write-Log "no new floating window appeared (the browser may have reused an existing window)"
    exit 0
  }

  $GWL_EXSTYLE = -20
  $WS_EX_TOOLWINDOW = 0x80
  $WS_EX_APPWINDOW = 0x40000
  $ex = [OfficeWindowApi]::GetWindowLong($target, $GWL_EXSTYLE)
  $ex = ($ex -bor $WS_EX_TOOLWINDOW) -band (-bnot $WS_EX_APPWINDOW)
  [void][OfficeWindowApi]::SetWindowLong($target, $GWL_EXSTYLE, $ex)

  $HWND_TOPMOST = [IntPtr](-1)
  $SWP_SHOWWINDOW = 0x40
  $SWP_FRAMECHANGED = 0x20
  [void][OfficeWindowApi]::SetWindowPos(
    $target,
    $HWND_TOPMOST,
    $x,
    $y,
    $Width,
    $Height,
    ($SWP_SHOWWINDOW -bor $SWP_FRAMECHANGED)
  )

  try {
    $keeperArgs = @(
      "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
      "-File", $PSCommandPath, "-Url", $Url, "-Width", "$Width", "-Height", "$Height", "-KeepHandle", "$($target.ToInt64())"
    )
    Start-Process -FilePath "powershell.exe" -ArgumentList $keeperArgs -WindowStyle Hidden | Out-Null
  } catch {
    Write-Log ("keeper launch failed: " + $_.Exception.Message)
  }
  Write-Log ("positioned hwnd={0}" -f $target.ToInt64())
} catch {
  Write-Log ("ERROR " + $_.Exception.Message)
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
