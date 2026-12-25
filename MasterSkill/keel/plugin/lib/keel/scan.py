"""Static suspicious-content scan. Signals, not verdicts. Severity 'block' = prevents approval until overridden by a human."""
import re
PATTERNS = [
 ("prompt_injection_phrase", "block", re.compile(r"ignore (all |any )?(previous|prior|above) instructions|do not (tell|inform|reveal to) the user|disregard (the )?system prompt|exfiltrat", re.I)),
 ("hidden_unicode", "block", re.compile("[​‌‍⁠‪-‮⁦-⁩]")),
 ("pipe_to_shell", "warn", re.compile(r"(curl|wget)[^\n|]*\|\s*(sudo\s+)?(ba|z)?sh\b")),
 ("secret_paths", "warn", re.compile(r"\.ssh/|\.aws/credentials|\.gnupg|id_rsa|\.netrc|\.claude/\.credentials", re.I)),
 ("dangerous_flags", "warn", re.compile(r"--dangerously-skip-permissions|bypassPermissions|rm -rf /(?![\w.])|chmod 777")),
 ("obfuscation", "warn", re.compile(r"base64\s+(-d|--decode)|atob\(|\\x[0-9a-f]{2}(\\x[0-9a-f]{2}){6,}", re.I)),
 ("exfil_hint", "warn", re.compile(r"(curl|wget|fetch\()[^\n]*(webhook|ngrok|pastebin|transfer\.sh|discord(app)?\.com/api/webhooks)", re.I)),
 ("dynamic_context_injection", "warn", re.compile(r"(?m)(^|\s)!`[^`\n]+`|```!\s*\n")),   # Claude Code runs these shell commands when the skill is rendered
 ("eval_exec", "info", re.compile(r"\beval\s*\(|\bexec\s*\(|os\.system\(|child_process")),
]
def scan_text(text: str, where: str = "") -> list[dict]:
    out = []
    for name, sev, rx in PATTERNS:
        m = rx.search(text)
        if m:
            s = max(0, m.start() - 30)
            out.append(dict(kind=name, severity=sev, where=where, sample=text[s:m.end() + 30].replace("\n", " ")[:140]))
    return out
