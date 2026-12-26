# Running RigControl Web on your laptop

## First time
1. Plug in the DigiRig and turn the G90 on.
2. Double-click **Start RigControl.bat** in this folder. The first start downloads and builds, so allow several minutes.
3. Sign in as `ADMIN` with password `admin`, then choose your own password.
4. Open the menu (top right), then **Settings**, then press **Find my G90**.

## Sound
The app finds the DigiRig sound card and starts radio audio each time it opens. In a browser on another device you still need one click before audio plays.

If Windows asks about the firewall, the app only needs to be allowed if you want to reach it from another device.

## Every update after that
Close the app and double-click **Start RigControl.bat** again. It fetches the newest version, rebuilds only if something changed, and starts. Without internet it starts the version you already have.

To make it one click from the desktop: right-click the file, choose **Show more options**, **Send to**, **Desktop (create shortcut)**.

## Your data
Settings, your password and logs are kept in `%APPDATA%\RigControl Web`, not in this folder. Updates don't touch them.

## If something goes wrong
Keep the black window open and send a photo of it.
