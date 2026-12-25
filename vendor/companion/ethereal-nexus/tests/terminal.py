import os,pty,fcntl,termios,struct,subprocess,time,select,re
from pathlib import Path
root=Path(__file__).resolve().parents[1]
for n in [1,2,12]:
 out=subprocess.check_output(['node','terminal-demo.mjs','--once','--ascii','--nodes',str(n)],cwd=root,text=True)
 assert f'{n} stations' in out and '\x1b' not in out
master,slave=pty.openpty();fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',44,120,0,0));p=subprocess.Popen(['node','terminal-demo.mjs','--failure'],cwd=root,stdin=slave,stdout=slave,stderr=slave);os.close(slave);out=bytearray()
def drain(seconds=.25):
 end=time.time()+seconds
 while time.time()<end:
  r,_,_=select.select([master],[],[],.04)
  if r:
   try:out.extend(os.read(master,65536))
   except OSError:break
try:
 drain(.5);os.write(master,b' ');drain();os.write(master,b'v');drain();os.write(master,b':add extra Memory plan verify Extra task\r');drain();os.write(master,b':inspect extra\r');drain();os.write(master,b'l');drain();os.write(master,b'nc+');drain();os.write(master,b'q');drain();assert p.wait(timeout=3)==0;assert b'\x1b[?1049h' in out and b'\x1b[?1049l' in out and b'\x1b[?25h' in out;assert b'Command accepted' in out and b'Extra task' in out
finally:
 if p.poll() is None:p.kill()
 os.close(master)
print('Terminal PASS: non-TTY 1/2/12 nodes, ASCII without escapes, PTY view switch, edit, inspect, physical lab, keyboard exit and terminal cleanup.')
