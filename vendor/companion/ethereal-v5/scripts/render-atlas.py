"""Optional contact-sheet generator. Requires Pillow and a local monospace font."""
from PIL import Image, ImageDraw, ImageFont
import json,sys,math
from pathlib import Path
root=Path(__file__).resolve().parents[1]
fonts=['/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf','/usr/share/fonts/truetype/liberation2/LiberationMono-Regular.ttf']
font=next((ImageFont.truetype(f,12) for f in fonts if Path(f).exists()),ImageFont.load_default())
for group,items in json.loads(Path(sys.argv[1]).read_text()).items():
 cols=10 if group=='evolution' else 10
 cw,ch=(160,163) if group!='children' else (160,110)
 scale=3 if group!='children' else 4
 image=Image.new('RGB',(cols*cw,math.ceil(len(items)/cols)*ch),'#111820');d=ImageDraw.Draw(image)
 for i,f in enumerate(items):
  x=i%cols*cw;y=i//cols*ch
  d.rectangle((x+2,y+2,x+cw-3,y+ch-3),fill=f['palette'][0],outline='#2a3743')
  ox=x+(cw-f['w']*scale)//2;oy=y+8
  for j,v in enumerate(f['g']):
   if v:
    xx=ox+j%f['w']*scale;yy=oy+j//f['w']*scale
    d.rectangle((xx,yy,xx+scale-1,yy+scale-1),fill=f['palette'][v])
  text=f['label'];parts=text.split(' / ',1)
  d.text((x+8,y+ch-34),parts[0],font=font,fill=f['palette'][4]);d.text((x+8,y+ch-18),parts[1],font=font,fill='#a6bbc5')
 image.save(root/'reference'/f'atlas-{group}.png',optimize=True)
 print(group,len(items),image.size)
