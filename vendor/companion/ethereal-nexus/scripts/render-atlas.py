from PIL import Image,ImageDraw,ImageFont
from pathlib import Path
import subprocess,json
root=Path(__file__).resolve().parents[1]
frames=json.loads(subprocess.check_output(['node','scripts/export-atlas.mjs'],cwd=root))
font=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',13)
for skin in dict.fromkeys(f['skin'] for f in frames):
 rows=[f for f in frames if f['skin']==skin];cols=5;w,h=224,163;im=Image.new('RGB',(cols*w,((len(rows)+cols-1)//cols)*h+36),'#090e14');d=ImageDraw.Draw(im);d.text((10,10),skin.upper()+' / NEXUS MOTION ATLAS — stage 5, t=1.25s',font=font,fill='#c4d4df')
 for i,f in enumerate(rows):
  x=(i%cols)*w;y=(i//cols)*h+36;img=Image.new('RGB',(f['w'],f['h']));img.putdata([tuple(bytes.fromhex(f['palette'][v][1:])) for v in f['g']]);img=img.resize((208,128),Image.Resampling.NEAREST);im.paste(img,(x+8,y+4));d.text((x+8,y+136),f['behavior'],font=font,fill='#a8bbc7')
 im.save(root/'reference'/('atlas-'+skin.lower()+'.png'))
print('Six motion atlases generated from actual renderer: '+str(len(frames))+' snapshots')
