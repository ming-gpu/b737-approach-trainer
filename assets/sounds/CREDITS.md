# Cockpit sound credits

The trainer uses a shared Web Audio graph when hosted and native HTML audio when
opened directly as a `file://` URL.
All files were trimmed, level-normalised and re-encoded to 44.1 kHz MP3 or 16-bit WAV
for the browser; loop files were crossfaded to loop smoothly.

## Creative Commons

- `ambience-737.mp3` — adapted from **“In-flight Ambience - Boeing - 737-838.wav”**
  by **digifishmusic** (Freesound 47254), licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  Source: https://freesound.org/people/digifishmusic/sounds/47254/
- `click.wav`, `toggle.wav` — adapted from **“Switch Click”** by
  **adamdavidsmith** (Freesound 877181), released under
  [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
  Source: https://freesound.org/people/adamdavidsmith/sounds/877181/
- `lever.wav` — adapted from **“Toggle Switch”** by **pillwave**
  (Freesound 423957), released under
  [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
  Source: https://freesound.org/people/pillwave/sounds/423957/
- `wind.mp3` — adapted from **“Boeing 737 Lot ambiance .wav”** by **fassaria**
  (Freesound 433005), released under
  [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
  Source: https://freesound.org/people/fassaria/sounds/433005/

## FlightGear 737-800YV (GPL-2.0)

The following files are adapted from the FlightGear **737-800YV** aircraft sound set
by Gabriel Hernandez (YV3399) and contributors, distributed under the
**GNU General Public License version 2.0** (see `LICENSE-GPL-2.0.txt`).
Source: https://github.com/YV3399/737-800YV/tree/master/Sounds

GPWS Mode 6 callout recordings are from the `Sounds/gpws` tree at commit
`2bc7d18907d4b9037d6e2eb38df6e1ab6e217abe`
(https://github.com/YV3399/737-800YV/tree/master/Sounds/gpws); leading/trailing
silence was trimmed, levels were matched to the minimums recording, and the files
were converted to mono 44.1 kHz MP3. Only the converted speech files are included.

- `engine-low.mp3` — from `FL2070/cfm11a.wav` and `FL2070/cfm11b.wav`
- `engine-high.mp3` — from `FL2070/cfm13a.wav` and `FL2070/cfm13b.wav`
- `starter.mp3` — from `FL2070/abn1strt.wav`
- `rumble.mp3` — from `rumble.wav`
- `flaps.mp3` — from `flaps.wav`
- `gear-motor.mp3`, `gear-lock.wav` — from `gear.wav`
- `touchdown.mp3` — from `wow.wav`
- `chime-item.mp3`, `chime-complete.mp3` — from `cabinalert.wav`
  and `cabincall.wav`
- `warning.wav` — from `fire-bell.wav`
- `ap-disconnect.mp3` — from `Apdisco.wav`
- `alt-alert.mp3` — from `altAlert.wav`
- `minimums.mp3` — from `gpws/minimums.wav`
- `approaching-minimums.mp3` — from `gpws/approaching-minimums.wav`
- `altitude-2500.mp3`, `altitude-1000.mp3`, `altitude-500.mp3`,
  `altitude-400.mp3`, `altitude-300.mp3`, `altitude-200.mp3`,
  `altitude-100.mp3`, `altitude-50.mp3`, `altitude-40.mp3`,
  `altitude-30.mp3`, `altitude-20.mp3`, `altitude-10.mp3` — from
  `gpws/altitude-{2500,1000,500,400,300,200,100,50,40,30,20,10}.wav`
- `reverser.mp3` — from `reverser.wav` (steady reverse-thrust section looped)

The Mode 6 callout triggers follow the Honeywell MK V/MK VII EGPWS Pilot Guide
(060-4241-000, pp. 21-22) and 737 MAX FCOM 15.20.30-32, with the 500 ft callout
configured as the hard-500 option.

These audio files are not affiliated with or endorsed by The Boeing Company or any
airline. They are used here as an unofficial familiarisation aid only.

## Synthetic ATC radio voices

The controller and pilot radio calls under `assets/atc/` were generated offline
with Google Gemini 3.8 Flash TTS using synthetic voice IDs configured for this
unofficial trainer, then band-limited, compressed and mixed with faint VHF
static. They are synthetic voices, not recordings of real controllers or real
radio traffic. The callsign, airports, frequencies and weather are training
scenario data. Radio phraseology assets are not affiliated with or endorsed by
The Boeing Company, Ryanair, LVNL or any air navigation service provider.

Synthetic voice IDs:

| Role | Voice ID |
| --- | --- |
| Amsterdam Control | `voice_t3pmp5gqydw8` |
| Eindhoven Arrival | `voice_sdvcsdf5zt5o` |
| Eindhoven Tower | `voice_3uflvbvdciap` |
| Eindhoven Ground | `voice_ywhx4zazisz8` |
| Pilot | `voice_tjhal8h8yp4a` |
| PM callouts | `voice_6265797et28b` |

## Synthetic PM callout voices

The pre-rendered PM callout clips under `assets/sounds/pm/` were generated
offline with Google Gemini 3.8 Flash TTS using the synthetic voice ID
`voice_6265797et28b`, then high-pass/low-pass filtered, lightly compressed and
encoded to mono 24 kHz MP3. They are synthetic voices, not recordings of real
crew members. The trainer plays these offline clips alongside PM callout text
and does not call a cloud TTS service at runtime. PM callout assets are not
affiliated with or endorsed by The Boeing Company, Ryanair or any airline.
