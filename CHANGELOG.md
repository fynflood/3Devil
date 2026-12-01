# Changelog

Each version's section becomes its release notes and what 3Devil shows after updating. Write for the people using the app, and add a section before tagging a release.

## 0.1.17

- **OrcaSlicer prints on Prusa printers:** 3Devil now tracks the parts actually on the plate, read from the print's file, instead of guessing from its name. OrcaSlicer names a print after the first model you loaded, so the name often pointed at the wrong part, or at one you'd already printed. A plate you dragged into Orca is matched to its job, and parts you left off the plate go back to the queue.
- **A short wait for new prints:** a new print on a Prusa printer shows as tracked after about half a minute, once its plate has been read. If the plate can't be read, 3Devil goes by the name as before.

## 0.1.16

- **Windows on Intel and AMD PCs:** the installer for ARM laptops no longer installs on other PCs, where it left a copy of 3Devil that Windows wouldn't start (*This app can't run on your PC*). It now says which installer to download instead. If you're seeing that message, install `3Devil_0.1.16_x64-setup.exe`; your projects and settings stay as they are.

## 0.1.15

- **Open a dragged plate in its slicer again:** a print job made by dragging parts into a slicer now has an *Open in* button, like the *Reopen in slicer* on jobs made with *Send to*. It offers the slicers that fit the printer the job is on or waiting for, and remembers the one you open it in.

## 0.1.14

- **Printers side by side:** the Printers screen fills the window with a tile for each printer: its camera, what's printing and the readings that matter, with the rest under *More readings*. Printers you've switched off shrink to a line at the bottom, and *Turn off* and *Remove* have moved into *Edit*.
- **Up next:** a plate that's sliced and waiting shows as *Up next* on its printer, and its parts say *Up next* instead of *queued*. When 3Devil can't tell which printer a plate is for, pick one with *Next on*, on the Printers screen or on the job.
- **Where you'll be after this print:** while parts are printing, their folder's progress bar, and the project's, shows in a muted green how far along you'll be once they're done.
- **Folders open in your file manager:** on Linux, the folder button could open a web browser instead.

## 0.1.13

- **Jobs on a printer stay whole:** a job that's printing keeps every part in it. Before, restarting 3Devil, or pausing and resuming a print, could split off any parts the print's file wasn't named after into a new job. A job is now only trimmed to what's printing at the moment the print is first picked up.

## 0.1.12

- **Whole plates on a Prusa:** a print with several parts on the bed now tracks all of them. PrusaSlicer names the file after the first part only, so 3Devil picked up just that one; it now reads what's on the plate from the print's file on the printer. This needs binary G-code (`.bgcode`), which PrusaSlicer makes by default for these printers.

## 0.1.11

- **Progress while it prints:** a plate that's on a connected printer shows how far along it is and the time left, in place of the *Printed* and *Failed* buttons. They come back when the printer stops.
- **Prusa cameras:** a Prusa printer can show its camera on the Printers page. Add the camera's address under *Camera* when editing the printer: the Buddy3D camera's own IP address, with its *Local Stream Mode* set to RTSP in the Prusa app, or any camera's full `rtsp://` address. It needs `ffmpeg`.
- **Rearrange your printers:** drag a printer by its grip on the Printers page, or move it with the arrow keys. The sidebar follows the same order.

## 0.1.10

- **Windows on ARM:** a native installer for laptops such as those with Snapdragon X chips. Thanks to jerosenwald-prog for adding it.
- **Plates counted properly:** a plate you print straight from Bambu Studio now counts every copy on it, read from the printer's copy of the file, instead of one copy of one part.
- **Stopping and restarting a plate:** if you stop a print to adjust it and start it again, the new run keeps the parts and copies of the first.

## 0.1.9

- **Filament left to print:** each project shows roughly how much filament it still needs next to the time left, and each part has a *Filament per copy* you can type in. Tracked prints record it from the slicer's figures: read from the print file on Bambu printers, and from the file's details on Klipper and Prusa.
- **Filled in from your Bambu printer:** parts with no weight yet get one from the sliced files the printer still keeps, so prints from before this update count too.
- **Project stats:** hover over a project's progress to see prints that worked and failed, printer time and filament used (including on failed prints), how much you print a day, what's left, and roughly when you'll finish.
- **Tidier project header:** time and filament left share one line, the progress lines up with the part panel, and an empty description no longer shows "Description".

## 0.1.8

- **Elegoo printers** such as the Saturn 4, Mars 5 and Centauri Carbon: find them with Scan, see the current print, time left and temperatures, including the resin vat and UV light, and watch the camera. Parts for an Elegoo resin printer open in CHITUBOX or Lychee Slicer when one is turned on.
- **Fixed running out of memory:** when another app started watching a Bambu printer's camera, 3Devil could use all the computer's memory until it was forced to close.
- **Cameras only run while you're looking:** they stop when you leave the Printers page or minimize the window, and start again when you come back.

## 0.1.7

- **Model Library** replaces the DriveThruRPG library, and sources are chosen and connected on that screen.
- **MyMiniFactory:** sign in to see your likes and collections, marked where you own a model, paste a link to add any model, and download what you own into a project.
- **Printers page** with live camera, current print, time left, temperatures, fans and filament.
- **Klipper printers** connect through Moonraker.
- **New slicers:** OrcaSlicer, Lychee Slicer and CHITUBOX, each of which can be turned on or off under Settings.
- **Default print presets:** choose one of your saved presets for Bambu Studio or PrusaSlicer under Settings, and new windows open with it.
- **Printing badge and live progress** on the part being printed. The rest of its job stays queued.
- **Remove folders** from a project, with the choice of moving them to the Trash.
- **Plates of several objects** are now tracked like single prints.
- **Tidier project view:** folders line up in columns and animate open and shut, the filters stay in view, the side panel slides, and buttons have tooltips.
- **Updates ask first:** an update found when 3Devil starts asks whether to install it now, and tells you what's in it.
