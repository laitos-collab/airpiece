<!-- Made by BUSY Bar Emulator from catalog.json. Edit it freely: once you change it, it is yours and is not made again. -->

# Air de la piece

Air de la piece estimates the relative humidity inside your home from the outdoor weather, without a sensor: cold outdoor air warmed up indoors gets drier, and the moisture you make at home adds to it. It shows whether the air is too dry, comfortable or too humid, and how close your windows are to fogging up.

## Try it in 30 seconds

Needs Internet (open-meteo, no key). The place defaults to Quebec City and can be changed in the settings.
1. Open the app: it shows the estimated humidity inside, from the weather outside, and the risk of condensation on the windows.
2. **Turn the wheel** to try another indoor temperature and see the humidity change. **OK** refreshes.

<img src="screenshots/front-1@8x.png" width="576" alt="Air de la piece, the front display">
<img src="screenshots/front-2@8x.png" width="576" alt="Air de la piece, the front display">
<img src="screenshots/back-1.png" width="480" alt="Air de la piece, the back display">

## How to use

- **Wheel turn**: Tries another indoor temperature
- **Wheel press**: Refreshes
- **Back**: Quits

Set your place, indoor temperature, moisture made indoors and your windows in the settings. Weather from Open-Meteo, no account or key; an Internet connection is needed.

## Settings

Change them in the BUSY Bar's local web interface.

- **Place name (shown on the back)**: Default: Quebec.
- **Latitude**: Default: 46.8139.
- **Longitude**: Default: -71.2080.
- **Indoor temperature (C)**: Default: 21.
- **Moisture made indoors**: Default: Normal (family, cooking).
- **Windows**: Default: Double glazing.

## Build and install

```sh
npm ci
npm run build         # dist/io.github.laitos-collab.airpiece.tgz
npm run app:install   # on a BUSY Bar connected over USB
```

Or open the folder in BUSY Bar Emulator and press Refresh.

## License

MIT: see [LICENSE](LICENSE).

Made for [BUSY Bar](https://busy.app).
