Write-Host "Собираем архив jira_ranker.zip..."
$files = "index.html", "style.css", "app.js", "sortable.min.js"
Compress-Archive -Path $files -DestinationPath "jira_ranker.zip" -Force
Write-Host "Архив успешно создан: jira_ranker.zip"
Write-Host "Теперь вы можете перенести этот архив на рабочий компьютер."
Pause
