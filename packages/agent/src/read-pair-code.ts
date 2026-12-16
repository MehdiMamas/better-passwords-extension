// Run by ops.ts on Windows (powershell, script on stdin). Kept as text so the compiled binary carries it.
export const READ_PAIR_CODE = String.raw`# Reads the 6-digit pairing code iCloud for Windows shows for the browser, from the accessibility
# tree (it works where the window is hidden from screen capture, as in a remote session). Prints the
# digits and nothing else; exits 1 if no such window shows within 15 seconds. Presses nothing.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]
$deadline = (Get-Date).AddSeconds(15)
while ((Get-Date) -lt $deadline) {
  $ids = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'iCloudPasswords*' } | ForEach-Object { $_.Id })
  foreach ($id in $ids) {
    $cond = New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, [int]$id)
    $windows = $A::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
    foreach ($w in $windows) {
      $text = ($w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) |
        ForEach-Object { $_.Current.Name }) -join ' '
      # the code shows as six digits, sometimes split in two groups of three
      $m = [regex]::Match($text, '(?<!\d)(\d{3})\s?(\d{3})(?!\d)')
      if ($m.Success) { Write-Output ($m.Groups[1].Value + $m.Groups[2].Value); exit 0 }
    }
  }
  Start-Sleep -Milliseconds 500
}
exit 1
`;
