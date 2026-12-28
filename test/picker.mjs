// Interactive Windows desktop smoke test: use only the dialogs owned by this test process.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { launch } from '../server.mjs'
import { fixture } from './fixture.mjs'

const run = promisify(execFile)
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
const files = fixture()
const server = await launch({ local: true })
const page = await browser.newPage()
page.setDefaultTimeout(10000)

async function select(path) {
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -Name Picker -Namespace Test -MemberDefinition '
      [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern int GetWindowLong(System.IntPtr hwnd,int index);
      [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetDlgItem(System.IntPtr hwnd,int id);
      [System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)] public static extern System.IntPtr SendMessage(System.IntPtr hwnd,int msg,int param,string text);
      [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool PostMessage(System.IntPtr hwnd,int msg,int param,int data);
    '
    $root = [Windows.Automation.AutomationElement]::RootElement
    $until = [DateTime]::UtcNow.AddSeconds(6)
    do {
      $picker = Get-CimInstance Win32_Process -Filter 'ParentProcessId=${process.pid}' |
        Where-Object { $_.Name -eq 'powershell.exe' -and $_.ProcessId -ne $PID -and $_.CommandLine -match 'OpenFileDialog' }
      if ($picker) {
        $condition = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ProcessIdProperty,[int]$picker.ProcessId)
        $dialog = $root.FindAll([Windows.Automation.TreeScope]::Children,$condition) |
          Where-Object { $_.Current.ClassName -eq '#32770' -and !$_.Current.IsOffscreen } | Select-Object -First 1
      }
    } until ($dialog -or [DateTime]::UtcNow -gt $until)
    if (!$dialog) { throw 'No file dialog visible' }
    if (!([Test.Picker]::GetWindowLong($dialog.Current.NativeWindowHandle,-20) -band 8)) { throw 'Dialog is not topmost' }
    if ($env:TEST_FILE) {
      $h = $dialog.Current.NativeWindowHandle
      $entry = [Test.Picker]::GetDlgItem($h,1148)
      $open = [Test.Picker]::GetDlgItem($h,1)
      if ($entry -eq [IntPtr]::Zero -or $open -eq [IntPtr]::Zero) { throw "Picker controls missing $entry $open" }
      [Test.Picker]::SendMessage($entry,0x000C,0,$env:TEST_FILE)
      [Test.Picker]::PostMessage($open,0x00F5,0,0)
    }
  `
  await run('powershell.exe', ['-NoProfile', '-Command', script],
    { windowsHide: true, timeout: 10000, env: { ...process.env, TEST_FILE: path || '' } })
}

try {
  await page.goto(server.url)
  await page.click('#open')
  await select()
  await page.getByText('Отменить выбор', { exact: true }).click()
  await page.getByText('Выбрать видео', { exact: true }).click()
  await select(files.mp4)
  await page.waitForFunction(() => document.querySelector('video').readyState >= 2)
  await page.click('#add')
  await select(files.sub)
  await page.waitForFunction(() => document.querySelector('#subs').value === 'external')
  assert.equal(await page.textContent('#add span'), 'Файл ASS')
  console.log('OK: Windows file dialogs visible and topmost, cancel, reopen, MP4 playback and external ASS')
} finally {
  await browser.close()
  server.close()
  files.cleanup()
}
