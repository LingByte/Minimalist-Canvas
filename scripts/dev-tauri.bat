@echo off
setlocal
rem Init the MSVC environment for `tauri dev` (cargo run) without hard-coding a VS edition.
rem Order: an open VS developer prompt (%VSINSTALLDIR%), then any VS 2019/2022 edition
rem (Community, Professional, Enterprise, BuildTools) located through vswhere, then the
rem classic Community path as a last resort. rustc also finds link.exe itself on most
rem setups, so `bun run tauri:dev` works without this script.

set "VCVARS="
if defined VSINSTALLDIR if exist "%VSINSTALLDIR%\VC\Auxiliary\Build\vcvars64.bat" set "VCVARS=%VSINSTALLDIR%\VC\Auxiliary\Build\vcvars64.bat"

if not defined VCVARS if exist "%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" (
    for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do (
        if exist "%%i\VC\Auxiliary\Build\vcvars64.bat" set "VCVARS=%%i\VC\Auxiliary\Build\vcvars64.bat"
    )
)

if not defined VCVARS if exist "%ProgramFiles%\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat" set "VCVARS=%ProgramFiles%\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat"

if not defined VCVARS (
    echo [dev-tauri] MSVC build tools not found. Install "Desktop development with C++" ^(Visual Studio or Build Tools^).
    echo [dev-tauri] If rustc can locate link.exe on its own, run: bun run tauri:dev
    exit /b 1
)

call "%VCVARS%" >NUL 2>&1
if errorlevel 1 (
    echo [dev-tauri] failed to init MSVC environment from "%VCVARS%"
    exit /b 1
)

cd /d "%~dp0.."
where link
bun run tauri:dev
