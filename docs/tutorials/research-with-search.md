# Research with search

**You will:** research a question on the web through your own search server, with sources.

1. Make sure search works. `./setup.sh` sets up [SearXNG](https://docs.searxng.org) at `http://127.0.0.1:8888` in podman or docker.
   `/doctor` shows whether it answers. If not, run `scripts/searxng.sh` (see [troubleshooting](../troubleshooting.md#search-finds-nothing)).
2. Ask, and ask for sources:

   ```
   compare three Rust HTTP clients for streaming uploads, with sources
   ```

3. The agent searches, reads the pages and answers with links. Searches go to your own server, which asks the search engines; no key
   is needed.
4. Type `/research` to see the findings and their sources on their own page. `/knowledge` searches what was kept.

**Safer reading:** web pages can contain text that tries to give the agent orders. Turn on the opt-in flag `injection_firewall`
(`/safety`, or `"experimental": { "injection_firewall": true }`) to have web results treated as untrusted data.
