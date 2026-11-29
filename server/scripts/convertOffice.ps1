param(
  [Parameter(Mandatory=$true)][string]$InputFile,
  [Parameter(Mandatory=$true)][string]$OutputFile,
  [ValidateSet('pdf','docx')][string]$Format = 'pdf'
)
$ErrorActionPreference = 'Stop'
$converterWord = $null
$converterDocument = $null
try {
  $converterWord = New-Object -ComObject Word.Application
  $converterWord.Visible = $false
  $converterWord.DisplayAlerts = 0
  $converterWord.AutomationSecurity = 3
  $converterWord.Options.UpdateLinksAtOpen = $false
  $converterDocument = $converterWord.Documents.Open($InputFile, $false, $true, $false)
  if ($Format -eq 'pdf') { $converterDocument.ExportAsFixedFormat($OutputFile, 17) }
  else { $converterDocument.SaveAs2([string]$OutputFile, 12) }
} finally {
  if ($null -ne $converterDocument) { $converterDocument.Close(0); [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($converterDocument) }
  if ($null -ne $converterWord) { $converterWord.Quit(); [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($converterWord) }
}
