# Audio, speech, music (`audio`)

Static snapshot. Live provider status: `keel playbook audio` or `keel capabilities --domain audio`.

## Procedure
1. STT: `keel captions FILE`. TTS: `keel tts TEXT OUT.wav`; verify by transcribing back (WER).
2. Normalize to -16 LUFS (`ffmpeg loudnorm`) and check clipping with `keel check audio`.

## Providers
- `cli/whisper-cli`: speech-to-text
- `recipe/audio-extract-wav`: extract audio
- `cli/keel-captions`: captions: keel captions
- `validator/audio`: clipping/silence
- `cli/keel-tts`: Piper/Kokoro
- `fluidsynth`: MIDI render
- `ffmpeg`: loudnorm/convert

## Verify with
`keel check audio`, `keel check subtitle`

## Needs the user's go-ahead
voice cloning of real people needs explicit consent
