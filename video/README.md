# The Stride Bar video

The 31-second film on the home page (`public/static/stride-bar.mp4`), made with [HyperFrames](https://github.com/heygen-com/hyperframes): HTML scenes rendered to MP4 in headless Chrome. No sound.

| Scene | File | |
| --- | --- | --- |
| 0–4.2 s | `compositions/desk.html` | the bar on a desk; the week lights up on its display, then the camera goes into it |
| 4.2–13.7 s | `compositions/tour.html` | the screens one after the other, as the wheel turns them |
| 13.7–21.2 s | `compositions/pair.html` | the code on the bar, typed on stridebar.app, the bar says hello |
| 21.2–26.4 s | `compositions/news.html` | a new run shows up by itself |
| 26.4–31.4 s | `compositions/end.html` | the icon, the name, stridebar.app |

Everything the bar shows is a real capture from the app (`busy-stride-bar/screenshots/`, demo mode), redrawn as LEDs by `tools/leds.mjs` into `assets/screens/`. The phone shows real captures of stridebar.app. The photo of the bar is the author's. In `desk.html` the LEDs are laid onto the photo's display in perspective, from its four corners measured on the picture (`GLASS`): measure them again if the photo changes.

```sh
cd video
npm run leds      # redraws assets/screens/ from the app's captures (busy-stride-bar next to this repo)
npm run dev       # preview in the browser
npm run check     # HyperFrames' checks
npm run render    # writes ../public/static/stride-bar.mp4
```

After a new render, refresh the poster: `ffmpeg -y -ss 3.2 -i ../public/static/stride-bar.mp4 -frames:v 1 -vf scale=1280:-2 -q:v 3 ../public/static/stride-bar-poster.jpg`.

Needs Node 22+ and FFmpeg. Set `DO_NOT_TRACK=1` to keep the HyperFrames CLI from sending telemetry.
