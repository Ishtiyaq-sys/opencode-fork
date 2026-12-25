# Images & graphics (`image`)

Static snapshot. Live provider status: `keel playbook image` or `keel capabilities --domain image`.

## Procedure
1. Author vectors/SVG or code-drawn images when exactness matters; use external generators only with the user's key and cost OK.
2. `keel check image FILE --opt min_w=... --opt expect_alpha=true --opt expect_text=[...]`; then look at the image.
3. Licensing: state provenance of any third-party asset.

## Providers
- `recipe/image-resize`: resize
- `recipe/image-convert`: convert
- `workflow/image-pipeline`: batch
- `skill/canvas-design`: poster/visual art
- `skill/algorithmic-art`: generative art
- `skill/theme-factory`: themes
- `gimp`: raster editing
- `rembg`: background removal
- `tesseract`: OCR text check

## Verify with
`keel check image`

## Needs the user's go-ahead
paid image-generation APIs
