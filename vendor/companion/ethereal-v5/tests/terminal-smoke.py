import os,pty,subprocess,select,time,termios,struct,fcntl
from pathlib import Path
root=Path(__file__).resolve().parents[1]
m,s=pty.openpty();fcntl.ioctl(s,termios.TIOCSWINSZ,struct.pack('HHHH',50,100,0,0))
p=subprocess.Popen(['node',str(root/'terminal-demo.mjs')],stdin=s,stdout=s,stderr=s);os.close(s)
log=bytearray()
def read(seconds=.3):
 end=time.monotonic()+seconds
 while time.monotonic()<end:
  if select.select([m],[],[],.05)[0]:
   try:log.extend(os.read(m,65536))
   except OSError:break
read(.4)
for key in [b'2',b'\x1b[A',b'\x1b[C',b't',b'c',b'm',b'+',b'\t',b'r',b's',b'v',b'-',b' ',b'w',b'q']:
 os.write(m,key);read(.1)
p.wait(timeout=5);read();os.close(m)
assert p.returncode==0
assert b'WRAITH' in log and b'04/10' in log and b'MATERIALIZE' in log and b'TALKING' in log and b'WORKFLOW:' in log
assert b'\x1b[?1049l' in log and b'\x1b[?25h' in log
print('PTY smoke PASS: input, theme, child controls, workflow, pause, alternate screen cleanup and exit.')
