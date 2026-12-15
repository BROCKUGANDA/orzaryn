@echo off
rem Start ORZARYN PostgreSQL (user instance, port 5432) at logon if not already running.
"C:\Program Files\PostgreSQL\17\bin\pg_ctl.exe" -D "C:\Users\HP\AppData\Local\orzaryn_pg" -l "C:\Users\HP\AppData\Local\orzaryn_pg\log.txt" -o "-p 5432" -w start >nul 2>&1
