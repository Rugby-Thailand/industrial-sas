# Print station for pallet stickers

A packing bay with its own printer needs one computer that stays on beside it.
Any phone can then tap Full, and the sticker comes out at that bay.

## Set it up

1. In the app, open **Storage map > Jobs > Settings > Sticker and bays** and
   name the bay.
2. On the bay's computer, open that bay's print station (the screen icon beside
   its name) and leave the page open where it can be seen. Chrome counts a
   minimised or fully covered window as hidden, and a hidden page does not
   print.
3. Stop the computer from sleeping.
4. On each phone at the bay, open **Pack** and choose the bay. Its stickers then
   print at that bay's station. A phone can send them to another bay instead.

Without the next section Chrome opens its print window for every sticker, and
somebody at the computer presses Print.

## Print without being asked

1. In the printer's driver, set the paper to 100 × 150 mm.
2. Make the sticker printer the computer's default printer.
3. Close every Chrome window, also the ones in the background.
4. Start Chrome with `--kiosk-printing` and open the print station.
   - Windows: right-click the Chrome shortcut, Properties, and add
     ` --kiosk-printing` at the end of **Target**.
   - macOS: `open -a "Google Chrome" --args --kiosk-printing`.
5. Tap Full once on a phone. Paper must come out with no window that asks.

The plan names Chrome's `SilentPrintingEnabled` policy as the official way to do
the same on Chrome 144 and later. It holds for the whole computer, not for one
page. Neither way was tried with a real label printer.

## When a sticker does not come out

- Nobody says whether a station is open. When a sticker still waits after
  8 seconds, the phone says that the bay has not taken it, and offers every
  other bay, or printing on the phone.
- A sticker that waits prints by itself when the station opens within a day.
- A page that was closed in the middle gives its sticker up after 90 seconds.
  Another page that is open for the bay takes it 90 seconds after it first saw
  it taken, and says that it may be a second copy. The same happens when the
  print window stands open that long and a second page is open for the bay.
- A sticker the station cannot read stays in its list. The page says so and
  tries again.

## What an open station costs

A station that waits calls nothing: its list is live. Each printed sticker adds
three calls (claim, read, done). Claim and done are changes, so each adds one
row to the authorization audit log.
