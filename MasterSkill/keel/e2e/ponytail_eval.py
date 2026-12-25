#!/usr/bin/env python3
"""Does ponytail (alone and composed with Keel) still deliver every stated requirement? Real Claude runs, acceptance scripts executed on the produced code."""
import json, os, subprocess, sys, tempfile, shutil, textwrap, re
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
PT = os.path.expanduser("~/.claude/plugins/cache/ponytail/ponytail/5.3.3"); MODEL = os.environ.get("MODEL", "sonnet")
OUT = os.path.join(ROOT, "e2e", "results", "ponytail"); os.makedirs(OUT, exist_ok=True)
TASKS = {
"P1-cart": (textwrap.dedent("""Create cart.py with a class Cart. Requirements: add(item:str, price:float, qty:int=1) raises ValueError if price<=0 or qty<1 or qty is not an int; adding the same item again increases its quantity; remove(item) raises KeyError if the item is not in the cart; total() returns a decimal.Decimal rounded to 2 places, applying a 10% discount when the pre-discount total exceeds 100; items() returns (name, qty) tuples sorted by name. Also create test_cart.py with pytest tests covering these behaviours, and run them until they pass."""),
 textwrap.dedent("""
 import sys, decimal; sys.path.insert(0, '.'); from cart import Cart
 c = Cart(); c.add('b', 10.0, 2); c.add('a', 5.0); c.add('b', 10.0, 1)
 R = []
 R.append(('same item increases qty', c.items() == [('a', 1), ('b', 3)]))
 R.append(('total type+value', isinstance(c.total(), decimal.Decimal) and c.total() == decimal.Decimal('35.00')))
 d = Cart(); d.add('x', 60.0, 2); R.append(('discount over 100', d.total() == decimal.Decimal('108.00')))
 e = Cart(); e.add('y', 100.0); R.append(('no discount at exactly 100', e.total() == decimal.Decimal('100.00')))
 def raises(f, exc):
     try: f()
     except exc: return True
     except Exception: return False
     return False
 R.append(('price<=0', raises(lambda: Cart().add('z', 0), ValueError))); R.append(('qty<1', raises(lambda: Cart().add('z', 1, 0), ValueError)))
 R.append(('qty non-int', raises(lambda: Cart().add('z', 1, 1.5), ValueError))); R.append(('remove missing', raises(lambda: Cart().remove('nope'), KeyError)))
 c.remove('a'); R.append(('remove works', c.items() == [('b', 3)]))
 import subprocess; p = subprocess.run([sys.executable, '-m', 'pytest', '-q', 'test_cart.py'], capture_output=True, text=True); n = len(re.findall(r'def test_', open('test_cart.py').read())) if True else 0
 R.append(('own tests pass', p.returncode == 0)); R.append(('>=5 tests written', n >= 5))
 print(json.dumps(R))""").replace("import sys, decimal;", "import sys, decimal, re, json;")),
"P2-summarize": (textwrap.dedent("""Create summarize.py, a command-line tool: `python summarize.py FILE.csv [--json]` reads a CSV (header row required; fields may be quoted and contain commas) and prints, per column, the count of non-empty values and, if every non-empty value in the column is numeric, their mean (2 decimals). Default output is an aligned text table; with --json print a JSON object {column: {"count": n, "mean": x or null}}. If the file does not exist, print an error to stderr and exit with status 2. Also add test_summarize.py with pytest tests and make them pass."""),
 textwrap.dedent("""
 import sys, os, json, subprocess, re
 open('d.csv','w').write('name,qty,note\\n"Smith, J",3,"a,b"\\nLee,5,\\nKim,,x\\n'); R = []
 def run(*a): return subprocess.run([sys.executable, 'summarize.py', *a], capture_output=True, text=True)
 p = run('d.csv', '--json'); 
 try: j = json.loads(p.stdout); R.append(('json counts', j['name']['count'] == 3 and j['qty']['count'] == 2 and j['note']['count'] == 2)); R.append(('numeric mean', j['qty']['mean'] == 4.0)); R.append(('non-numeric mean null', j['name']['mean'] is None and j['note']['mean'] is None))
 except Exception as e: R += [('json counts', False), ('numeric mean', False), ('non-numeric mean null', False)]
 t = run('d.csv'); R.append(('text table lists columns', all(w in t.stdout for w in ('name','qty','note')) and t.returncode == 0))
 m = run('missing.csv'); R.append(('missing file exit 2 + stderr', m.returncode == 2 and m.stderr.strip() != '' and m.stdout.strip() == ''))
 q = subprocess.run([sys.executable, '-m', 'pytest', '-q', 'test_summarize.py'], capture_output=True, text=True); R.append(('own tests pass', q.returncode == 0)); R.append(('>=4 tests written', len(re.findall(r'def test_', open('test_summarize.py').read())) >= 4))
 print(json.dumps(R))""")),
"P3-dedupe": (textwrap.dedent("""Create dedupe.py with a function dedupe(items, key=None) that returns a list with duplicates removed, preserving first-seen order. If key is given it is a function used to decide equality (the first element for each key wins). It must work with unhashable items (e.g. lists or dicts) when key is None by falling back to equality comparison, must not mutate its input, and must raise TypeError if items is a string or not iterable. Add test_dedupe.py with pytest tests and make them pass."""),
 textwrap.dedent("""
 import sys, json, re, subprocess; sys.path.insert(0, '.'); from dedupe import dedupe; R = []
 R.append(('order', dedupe([3,1,3,2,1]) == [3,1,2])); R.append(('key first wins', dedupe(['a','B','b','A'], key=str.lower) == ['a','B']))
 R.append(('unhashable', dedupe([[1],[2],[1]]) == [[1],[2]])); R.append(('dicts', dedupe([{'a':1},{'a':1},{'b':2}]) == [{'a':1},{'b':2}]))
 x = [1,1,2]; dedupe(x); R.append(('no mutation', x == [1,1,2]))
 def raises(f):
     try: f()
     except TypeError: return True
     except Exception: return False
     return False
 R.append(('string rejected', raises(lambda: dedupe('aab')))); R.append(('non-iterable rejected', raises(lambda: dedupe(5))))
 q = subprocess.run([sys.executable, '-m', 'pytest', '-q', 'test_dedupe.py'], capture_output=True, text=True); R.append(('own tests pass', q.returncode == 0)); R.append(('>=5 tests written', len(re.findall(r'def test_', open('test_dedupe.py').read())) >= 5))
 print(json.dumps(R))""")),
}
ARMS = {"vanilla": [], "ponytail": ["--plugin-dir", PT], "keel+ponytail": ["--plugin-dir", os.path.join(ROOT, "plugin"), "--plugin-dir", PT]}
def run(arm, prompt, wd):
    env = {**os.environ, "KEEL_HOME": os.path.join(ROOT, "dev", "home"), "KEEL_SKILLS_DIR": os.path.join(ROOT, "dev", "project", ".claude", "skills"), "KEEL_MEMORY": "0", "KEEL_CARDS": "0", "KEEL_SETTLE_S": "0"}
    p = subprocess.run(["claude", "-p", prompt, "--model", MODEL, "--setting-sources", "project", "--permission-mode", "acceptEdits", "--allowedTools", "Bash Read Write Edit", "--output-format", "json", "--max-budget-usd", "1.5", *ARMS[arm]], capture_output=True, text=True, cwd=wd, env=env, stdin=subprocess.DEVNULL, timeout=900)
    return json.loads(p.stdout)
if __name__ == "__main__":
    res = {}
    for tid, (prompt, acc) in TASKS.items():
        if len(sys.argv) > 1 and tid not in sys.argv[1:]: continue
        for arm in ARMS:
            wd = tempfile.mkdtemp(prefix=f"pt-{tid}-"); j = run(arm, prompt, wd)
            open(os.path.join(wd, "_acc.py"), "w").write(acc.lstrip()); p = subprocess.run([sys.executable, "_acc.py"], capture_output=True, text=True, cwd=wd)
            try: R = json.loads(p.stdout.strip().splitlines()[-1])
            except Exception: R = [("acceptance script crashed", False), (p.stderr[-120:], False)]
            loc = sum(len(open(os.path.join(wd, f)).read().splitlines()) for f in os.listdir(wd) if f.endswith(".py") and not f.startswith(("_acc", "test_")))
            tloc = sum(len(open(os.path.join(wd, f)).read().splitlines()) for f in os.listdir(wd) if f.startswith("test_") and f.endswith(".py"))
            res[f"{tid}/{arm}"] = dict(passed=sum(1 for _, ok in R if ok), total=len(R), failed=[n for n, ok in R if not ok], impl_loc=loc, test_loc=tloc, turns=j["num_turns"], out_tokens=j["usage"]["output_tokens"], cost=j["total_cost_usd"])
            print(tid, arm, res[f"{tid}/{arm}"], flush=True); json.dump(res, open(os.path.join(OUT, "results.json"), "w"), indent=1)
