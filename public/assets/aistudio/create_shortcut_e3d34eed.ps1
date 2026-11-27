# Desktop + Start Menu par "Shabeer AI Video Maker" shortcut (apne logo ke saath, bina console window)
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$pyw = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source
if (-not $pyw) { Write-Host "pythonw.exe nahi mila - Python install karte waqt 'Add to PATH' tick karein."; exit 1 }
$shell = New-Object -ComObject WScript.Shell
$targets = @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'))
foreach ($dir in $targets) {
  $lnk = $shell.CreateShortcut((Join-Path $dir 'Shabeer AI Video Maker.lnk'))
  $lnk.TargetPath = $pyw
  $lnk.Arguments = '"' + (Join-Path $here 'app.py') + '"'
  $lnk.WorkingDirectory = $here
  $lnk.IconLocation = (Join-Path $here 'assets\icon.ico')
  $lnk.Description = 'Shabeer AI Video Maker'
  $lnk.Save()
}
Write-Host "Shortcut ban gaya: Desktop aur Start Menu."
