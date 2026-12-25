import json
from pathlib import Path
R={}
def add(group, name, color, art, description=''):
 R.setdefault(group,[]).append(dict(name=name,color=color,lines=art.splitlines(),description=description))
# Original V5 introductory lineup, exactly as authored.
for n,c,a in [
('ETHEREAL','#a4d4c6','''   ▄████▄   
 ▄██▀  ▀██▄ 
 ██ ▪  ▪ ██ 
 ▀██▄▄▄▄██▀ 
   ▀████▄   
      ▀██▄  '''),
('WRAITH','#b3b9d3','''    ▄██▄    
  ▄██████▄  
 ██▀ ▪▪ ▀██ 
▐████▄▄████▌
██▀ ▀██▀ ▀██
▀     ▀    ▀'''),
('SERAPH','#dfd3ae','''    ▀▀▀▀    
    ▄██▄    
▄▄▄██▪▪██▄▄▄
▀██████████▀
 ▄█▀▐██▌▀█▄ 
     ▀▀     '''),
('VESPER','#c2a8e4','''  ▄█████▄  
 ██▀    ▀█ 
██    ▪  ▀ 
██       ▄ 
 ▀██▄▄▄██▀ 
   ▀██▀    '''),
('RELIC','#d0d0bb','''   ▄████▄   
 ▄██▀▀▀▀██▄ 
 ██ ▣  ▪ ██ 
 ▀██▄▾▄██▀  
   █ █ █    
   ▀▀▀▀▀    '''),
('AEON','#9dbfdc','''   ▄████▄   
 ▄█▀    ▀█▄ 
 █▌  ▄▄  ▐█ 
 █▌  ██  ▐█ 
 ▀█▄    ▄█▀ 
   ▀████▀   ''')]:add('lineup',n,c,a)
for n,c,a,d in [
('01 · Origin','#6d9890','   ▄▄   \n  ▐██▌  \n   ▀▀   ','A dormant energy core.'),
('02 · Awakening','#8db9ad','  ▄██▄  \n ██▪▪██ \n  ▀██▀  \n    ▀▄  ','Develops eyes and basic consciousness.'),
('03 · Manifestation','#a4d4c6','  ▄████▄  \n ██▀  ▀██ \n ██ ▪▪ ██ \n  ▀████▀  \n     ▀█▄  ','Acquires its recognizable physical identity.'),
('04 · Adaptation','#a7ced5',' ▄  ▄██▄  ▄ \n ▀███▪▪███▀ \n    ▀██▀    \n  ▄▀ ██ ▀▄  \n  ▀  ▀▀  ▀  ','Develops temporary limbs and sensory appendages.'),
('05 · Neural expansion','#b0badf',' ▄▀ ▄██▄ ▀▄ \n █▄██▪▪██▄█ \n   ▀████▀   \n ▄▀  ██  ▀▄ \n ▀   ▀▀   ▀ ','Adds external processing structures.'),
('06 · Distributed mind','#b7a7df','   ▄████▄   \n ▄██ ▪▪ ██▄ \n  ▀██████▀  \n  ▄  ██  ▄  \n ▐█▌▐██▌▐█▌ \n  ▀  ▀▀  ▀  ','Supports independent child organisms.'),
('07 · Guardian','#abcbdc','  ▄██████▄  \n █▀ ▄██▄ ▀█ \n▐█ ██▪▪██ █▌\n █▄ ▀██▀ ▄█ \n  ▀██████▀  ','Deploys an external protective shell.'),
('08 · Ascendant','#c2c2e6',' ▄  ▄██▄  ▄ \n ██▄█▪▪█▄██ \n ▀████████▀ \n▄█▀ ▐██▌ ▀█▄\n▀   ▐██▌   ▀','Develops additional neural pathways and appendages.'),
('09 · Transcendence','#d2cfed',' ▪ ▄ ▄▄ ▄ ▪ \n ▀█▄████▄█▀ \n██▀ ▪  ▪ ▀██\n █▄██████▄█ \n ▀█▀▐██▌▀█▀ \n     ▀▀     ','Develops a crown and multiple energy structures.'),
('10 · Singularity','#d9ece6','  ▄  ▄█▄  ▄  \n ▀██▄███▄██▀ \n▄██▀ ▪ ▪ ▀██▄\n ███▄ ▄▄ ▄███ \n▄▀▀████████▀▀▄\n▀  ▐██████▌  ▀\n  ▄▀ ▐██▌ ▀▄  \n      ▀▀      ','The most elaborate physical form.')]:add('evolution',n,c,a,d)
for n,c,a,d in [
('ETHEREAL','#a4d4c6',''' ▄   ▄██▄   ▄ 
 ▀█▄██████▄█▀ 
▄▄██▀ ▪▪ ▀██▄▄
▀███▄    ▄███▀
  ▀████████▀  
▄█▀  ▐██▌  ▀█▄
▀    ▐██▌    ▀
      ▀█▄     
        ▀     ''','Omni-organism'),
('WRAITH','#b3b9d3',''' ▄    ▄██▄    ▄ 
 ██▄████████▄██ 
 ███▀ ▪  ▪ ▀███ 
█████▄    ▄█████
██▀██████████▀██
█ ▄█▀████▀█▄ █
▀ ▀  ▐██▌  ▀ ▀
     ▐██▌      
      ▀▀       ''','Dark sovereign'),
('SERAPH','#e3d8ac','''   ▀▀▀▀▀▀▀▀   
 ▄    ▄██▄    ▄ 
 ███▄██▪▪██▄███ 
▄▄▀██████████▀▄▄
██▄▀████████▀▄██
▀▀ ▄▀▐████▌▀▄ ▀▀
  ▀  ▐████▌  ▀  
      ▐██▌      
       ▀▀       ''','Celestial sovereign'),
('VESPER','#c2a8e4','''   ▄██████▄   
 ▄██▀    ▀██▄ 
▄██▀   ▄▄   ▀ 
██    ▐██▌    
██  ▪  ▀▀     
▀██▄     ▄██▄ 
  ▀████████▀  
 ▄▀  ▐██▌  ▀▄ 
     ▀▀       ''','Infinite crescent'),
('RELIC','#d0d0bb',''' ▄   ▄██▄   ▄ 
 ██▄██████▄██ 
▄███▀ ▣▪ ▀███▄
██▐██▄ ▾▄██▌██
▀█▄ ▀████▀ ▄█▀
 ▐█ ▐█╫╫█▌ █▌ 
 ▐█  ▀▀▀▀  █▌ 
 ▀▀ ▄████▄ ▀▀ 
    ▀████▀    ''','Ancient machine god'),
('AEON','#a5c9e4','''    ▄████▄    
 ▄██▀    ▀██▄ 
▄█▀ ▄████▄ ▀█▄
█▌ █▀ ▄▄ ▀█ ▐█
█▌ █ ▐██▌ █ ▐█
▀█▄▀█▄▀▀▄█▀▄█▀
 ▀██▄▀▀▀▀▄██▀ 
   ▀██████▀   
       ▪      ''','Living singularity')]:add('stage10',n,c,a,d)
for n,a in [
('01 · Full context','  ▄  ▄████▄  ▄  \n  ▀███▪▪███▀  \n     ▀████▀     \n  ▄▀  ▐██▌  ▀▄  \n  ▀    ▀▀    ▀  '),
('02 · Retract appendages','  ▪  ▄████▄  ▪  \n    ██▪▪██     \n  ▪  ▀██▀  ▪   \n     ▐██▌       \n      ▀▀        '),
('03 · Pull information inward',' ▄   ▪    ▪   ▄ \n  ▀▄  ▄█▄  ▄▀  \n ▪  ▀▐███▌▀  ▪ \n  ▄▀  ▀█▀  ▀▄  \n ▀     ▪      ▀ '),
('04 · Concentrated memory core','               \n      ▄▄▄      \n     ▐███▌     \n      ▀▀▀      \n               '),
('05 · Reconstruct from retained context','     ▄████▄     \n   ▄██▀  ▀██▄   \n  ▐██ ▪  ▪ ██▌  \n   ▀████████▀   \n      ▀██▄      ')]:add('compaction',n,'#d4d9ff' if n.startswith('04') else '#9faee3',a)
for n,c,a,d in [
('WRAITH','#87d5b0',' ▄██▄ \n██▪▪██\n▀████▀\n ▀  ▀ ','Implementation'),
('AEON','#91bce9',' ▄██▄ \n█▌▪ ▐█\n ▀██▀ \n▪    ▪','Research'),
('SERAPH','#e5d29a',' ▀▀▀▀ \n▄██▪██▄\n▀█████▀\n  ▀▀  ','Verification'),
('RELIC','#dcb18b',' ▄██▄ \n██▪▣██\n ▀██▀ \n  ╫╫  ','Recovery')]:add('children',n,c,a,d)
for n,c,a,d in [
('Hive consciousness','#b6a8df','    ▄████▄    \n   ██▪  ▪██   \n    ▀████▀    \n  ▄   ██   ▄  \n ▐█▌ ▐██▌ ▐█▌ \n  ▀   ▀▀   ▀  ','One organism separates into several coordinated entities.'),
('Neural bloom','#beaedf',' ▄   ▄█▄   ▄ \n ▀█▄█████▄█▀ \n▄▄██ ▪ ▪ ██▄▄\n▀███▄   ▄███▀\n ▄▀▀█████▀▀▄ \n▀     ▀     ▀','External structures unfold like digital petals during complex reasoning.'),
('Shadow traversal','#a6aec7',' ▄████▄       \n ██▪▪██ ▪     \n ▀████▀  ▄ ▪  \n    ▀██▄  ▀▄  \n       ▀  ▪ ▪ ','Wraith dissolves into shadow blocks and materializes at another panel.'),
('Celestial shield','#e4d4a5','    ▀▀▀▀    \n ▄████████▄ \n██▀▄██▄ ▀██\n██ ██▪▪██ ██\n▀█▄▀████▀▄█▀\n  ▀██████▀  ','Seraph extends wings and forms a protective barrier.'),
('Model reconstruction','#a8bce4','   ▄████▄   \n ▄██ ▪▪ ██▄ \n  ▀██████▀  \n    ▐██▌    \n ▄▄  ▀▀  ▄▄ \n ▀▀      ▀▀ ','Detaches its processing core and replaces it during model switching.'),
('Memory orbit','#91d2d4',' ▄    ▪    ▄ \n ▀  ▄██▄   ▀ \n▪  ██▪▪██  ▪\n   ▀████▀   \n ▄   ▀█▄   ▄ \n ▀    ▪    ▀ ','Retrieved knowledge forms blocks that orbit the organism before absorption.'),
('Agent fusion','#a8d5be',' ▄▄  ▄██▄  ▄▄ \n ▀▀▄██▪▪██▄▀▀ \n    ▀████▀    \n ▄▄   ██   ▄▄ \n  ▀▀▄▐██▌▄▀▀  ','Multiple child organisms converge and reconstruct the parent.'),
('Transcendence burst','#d2b9ef',' ▪ ▄  ▄  ▄ ▪ \n  ▀█▄██▄█▀  \n▄██▀ ▪▪ ▀██▄\n ▀████████▀ \n ▄▀ ▐██▌ ▀▄ \n▪    ▀▀    ▪','A completed and validated evolution briefly releases energy blocks.')]:add('experimental',n,c,a,d)
# UI-specific sprites, separate from runtime frames.
add('layout','Living workspace · floating parent','#a4d4c6',' ▄  ▄██▄  ▄ \n ▀███▪▪███▀ \n    ▀██▀    \n  ▄▀ ██ ▀▄  \n  ▀  ▀▀  ▀  ')
add('layout','Advanced intelligence monitor','#b8b0df','     ▪    ▄██▄    ▪     \n  ▄   ▄████████▄   ▄  \n  ▀██▄██▀ ▪▪ ▀██▄██▀  \n▄▄██▀████▄  ▄████▀██▄▄\n▀▀    ▀████████▀    ▀▀\n  ▄█▀   ▐████▌   ▀█▄  \n  ▀     ▐████▌     ▀  \n         ▀██▀         ')
add('layout','Child network · parent','#b9addf','  ▄████▄  \n ██▀  ▀██ \n▄██ ▪▪ ██▄\n▀████████▀\n   ▐██▌   \n    ▀▀    ')
add('layout','Child network · Aeon','#91bce9',' ▄██▄ \n█▌◎▐█\n ▀██▀ \n ▪  ▪ ')
add('layout','Child network · Seraph','#e4d19a',' ▀▀▀▀ \n▄██▪▪██▄\n▀██████▀\n  ▀▀  ')
add('layout','Child network · sleeping Relic','#8b969e',' ▄██▄ \n██──██\n ▀██▀ \n  ╫╫  ')
add('layout','Child network · Wraith','#87d5b0',' ▄██▄ \n██▪▪██\n▀████▀\n ▀  ▀ ')
add('layout','Child network diagram parent','#a4d4c6','    ▄████▄    \n ▄██▀    ▀██▄ \n ██  ▪  ▪  ██ \n ▀██████████▀ \n    ▀████▀    \n      ▐█▌     ')
add('theme','Theme preview','#a4d4c6','  ▄████▄  \n ██▀  ▀██ \n ██ ▪▪ ██ \n ▀██████▀ \n    ▀██▄  ')
add('task','Task color indicator','#86d7b3','▄██▄\n██▪▪██\n▀████▀')
Path('reference/sprites.json').write_text(json.dumps(R,ensure_ascii=False,indent=2)+'\n')
print({k:len(v) for k,v in R.items()})
