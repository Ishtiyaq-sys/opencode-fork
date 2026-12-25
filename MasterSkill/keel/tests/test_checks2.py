import struct, pytest
from keel import checks, checks2

V = [(0,0,0),(1,0,0),(1,1,0),(0,1,0),(0,0,1),(1,0,1),(1,1,1),(0,1,1)]
F = [(0,2,1),(0,3,2),(4,5,6),(4,6,7),(0,1,5),(0,5,4),(1,2,6),(1,6,5),(2,3,7),(2,7,6),(3,0,4),(3,4,7)]
def stl(p, faces=F):
    open(p, "w").write("solid c\n" + "".join("facet normal 0 0 0\nouter loop\n" + "".join("vertex %g %g %g\n" % V[i] for i in t) + "endloop\nendfacet\n" for t in faces) + "endsolid\n"); return str(p)

def test_geometry_cube_ok_and_bbox(tmp_path):
    p = stl(tmp_path / "c.stl"); r = checks2.geometry(p, bbox=[1, 1, 1]); assert r["result"] == "pass" and abs(r["details"]["volume"] - 1) < 1e-6
    assert checks2.geometry(p, bbox=[2, 1, 1])["result"] == "fail"

def test_geometry_binary_and_open_and_inverted(tmp_path):
    b = tmp_path / "b.stl"; b.write_bytes(b"\0" * 80 + struct.pack("<I", 12) + b"".join(struct.pack("<12fH", 0, 0, 0, *V[a], *V[c], *V[d], 0) for a, c, d in F))
    assert checks2.geometry(str(b))["result"] == "pass"
    assert "open edges" in checks2.geometry(stl(tmp_path / "o.stl", F[1:]))["summary"]
    assert "negative signed volume" in checks2.geometry(stl(tmp_path / "i.stl", [(a, c, b_) for a, b_, c in F]))["summary"]

def test_subtitle_overlap_and_wer(tmp_path):
    s = tmp_path / "a.srt"; s.write_text("1\n00:00:00,500 --> 00:00:02,000\nHello world\n\n2\n00:00:01,900 --> 00:00:03,000\nSecond cue\n")
    assert "overlaps" in checks2.subtitle(str(s))["summary"]
    ok = tmp_path / "b.srt"; ok.write_text("1\n00:00:00,000 --> 00:00:02,000\nthe quick brown fox\n"); sc = tmp_path / "s.txt"; sc.write_text("the quick brown fox")
    assert checks2.subtitle(str(ok), script=str(sc))["result"] == "pass"; sc.write_text("a completely different script text here")
    assert "WER" in checks2.subtitle(str(ok), script=str(sc))["summary"]

PAIRS_OK = [("The cat sat on the mat.", "A cat sat on the mat."), ("We shipped in March and sales rose 40%.", "Sales rose 40% after we shipped in March."),
            ("Please send the report by Friday.", "Could you send the report by Friday?"), ("The meeting is at 3 pm in room 4.", "The meeting starts at 3 pm, in room 4.")]
PAIRS_BAD = [("The cat sat on the mat.", "The cat sat on the mat. Studies show cats always prefer mats."), ("Sales rose.", "Sales rose because of the 2024 redesign by Acme Corp."),
             ("We shipped in March.", "We shipped in March, which guarantees a 90% retention rate."), ("The tool parses files.", "The tool parses files and is the fastest in the industry.")]
@pytest.mark.parametrize("a,b", PAIRS_OK)
def test_added_claims_faithful_rewrites_pass(tmp_path, a, b):
    (tmp_path / "a").write_text(a); (tmp_path / "b").write_text(b); assert checks2.added_claims(str(tmp_path / "a"), str(tmp_path / "b"))["result"] == "pass"
@pytest.mark.parametrize("a,b", PAIRS_BAD)
def test_added_claims_injected_claims_flagged(tmp_path, a, b):
    (tmp_path / "a").write_text(a); (tmp_path / "b").write_text(b); assert checks2.added_claims(str(tmp_path / "a"), str(tmp_path / "b"))["result"] == "fail"

def test_data_checks(tmp_path):
    p = tmp_path / "d.csv"; p.write_text("id,v\n1,\n2,\n2,5\n"); r = checks2.data(str(p), key="id")
    assert r["result"] == "fail" and r["details"]["duplicate_keys"] == 1

def test_image_alpha_and_blank(tmp_path):
    from PIL import Image
    Image.new("RGBA", (10, 10), (0, 0, 0, 0)).save(tmp_path / "t.png"); assert checks2.image(str(tmp_path / "t.png"), expect_alpha=True)["result"] == "pass"
    Image.new("RGB", (10, 10), (9, 9, 9)).save(tmp_path / "b.png"); assert "uniform" in checks2.image(str(tmp_path / "b.png"))["summary"]

def test_stubs_detects_placeholders(tmp_path):
    import subprocess; r = str(tmp_path); g = lambda *a: subprocess.run(["git", "-C", r, *a], check=True, capture_output=True)
    g("init", "-q"); g("config", "user.email", "a@b"); g("config", "user.name", "t"); (tmp_path / "x.py").write_text("def f():\n    return 1\n"); g("add", "."); g("commit", "-qm", "i")
    (tmp_path / "x.py").write_text("def f():\n    raise NotImplementedError\n"); assert checks2.stubs(r)["result"] == "fail"
    (tmp_path / "x.py").write_text("def f():\n    return 2\n"); assert checks2.stubs(r)["result"] == "pass"

def test_registry_has_new_checks():
    for k in ("subtitle", "image", "geometry", "data", "stubs", "added_claims", "http_contract", "av_sync"): assert k in checks.REGISTRY
