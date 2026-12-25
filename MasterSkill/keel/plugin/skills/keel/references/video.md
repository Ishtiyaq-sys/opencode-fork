# Video production (`video`)

Static snapshot. Live provider status: `keel playbook video` or `keel capabilities --domain video`.

## Procedure
1. Script -> shot list -> assets -> narration (`keel tts`) -> captions (`keel captions`) -> assemble with ffmpeg.
2. Verify: `keel check video` (decode, black frames, silence), `keel check subtitle` (+ WER vs script), `keel check av_sync`; open the contact sheet and judge legibility/framing.
3. Re-render only failing scenes.

## Providers
- `cli/ffmpeg`: assembly, cut, concat, overlay, loudnorm
- `recipe/video-to-mp4`: transcode
- `recipe/video-to-gif`: gif
- `recipe/ffprobe-info`: inspect
- `workflow/video-make-and-verify`: create+verify
- `whisper-cli`: captions (needs ggml model)
- `cli/keel-tts`: narration: Piper/Kokoro
- `blender`: 3D scenes
- `hyperframes`: HTML->MP4 compositions (verify licence before adopting)

## Verify with
`keel check video`, `keel check audio`, `keel check subtitle`, `keel check av_sync`, `keel check image`

## Needs the user's go-ahead
paid generative providers (cost confirmation per job)
