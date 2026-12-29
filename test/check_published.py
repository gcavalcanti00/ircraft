#!/usr/bin/env python3
"""Verifica o site publicado no GitHub Pages com Chromium headless.

Checa:
  1. A página pública carrega (título, tela de conexão, preset Ergo Testnet).
  2. Todos os assets respondem sem 404/erro de rede (CSS, JS, módulos, logo).
  3. Dois clientes reais conectam por wss:// no Ergo Testnet a partir da URL pública,
     trocam mensagem de canal e privada, tópico e nick, e desconectam.

Uso: python3 test/check_published.py [--url URL]
"""
import secrets
import sys
import time
from pathlib import Path
from urllib.parse import urljoin

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
RESULTS = ROOT / "test" / "results"
RESULTS.mkdir(parents=True, exist_ok=True)
LOG_PATH = RESULTS / "published-check.log"
SITE_URL = "https://gcavalcanti00.github.io/ircraft/"
RUN = secrets.token_hex(3)
LOG = []


def log(msg):
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    LOG.append(line)
    print(line, flush=True)


def save_log():
    LOG_PATH.write_text("\n".join(LOG) + "\n", encoding="utf-8")


def wait_text(page, selector, needle, timeout=20000):
    page.wait_for_function(
        "([sel, text]) => { const el = document.querySelector(sel); return el && el.innerText.toLowerCase().includes(text.toLowerCase()); }",
        arg=[selector, needle],
        timeout=timeout,
    )


def wait_buffer_title(page, name, timeout=25000):
    page.wait_for_function(
        "(name) => { const el = document.querySelector('#buffer-title'); return el && el.innerText.trim().toLowerCase() === name.toLowerCase(); }",
        arg=name,
        timeout=timeout,
    )


def connect_ws(page, ws_url, nick, channel, timeout=45000):
    page.wait_for_selector("#connect-form", state="visible", timeout=timeout)
    page.fill("#connect-ws", ws_url)
    page.fill("#connect-nick", nick)
    page.fill("#connect-channel", channel)
    page.click("#connect-submit")
    page.wait_for_selector("#workspace", state="visible", timeout=timeout)
    wait_text(page, "#conn-status-label", "Connected", timeout=timeout)
    wait_buffer_title(page, channel, timeout=timeout)


def send_message(page, text):
    page.fill("#composer-input", text)
    page.press("#composer-input", "Enter")


def open_query(page, nick):
    selector = f'.buffer-item[data-buffer-id="q:{nick.lower()}"]'
    page.wait_for_selector(selector, timeout=20000)
    page.click(selector)


def main():
    global SITE_URL
    if "--url" in sys.argv:
        SITE_URL = sys.argv[sys.argv.index("--url") + 1]
    SITE_URL = SITE_URL.rstrip("/") + "/"
    log(f"== Verificando site publicado: {SITE_URL} ==")

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                executable_path="/usr/bin/chromium",
                headless=True,
                args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
            )
            try:
                ctx_a = browser.new_context(viewport={"width": 1440, "height": 950}, locale="pt-BR")
                page = ctx_a.new_page()
                responses = {}
                failures = []
                errors = []
                page.on("response", lambda r: responses.__setitem__(r.url, r.status))
                page.on("requestfailed", lambda r: failures.append(f"{r.url} :: {r.failure}"))
                page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
                page.on("console", lambda m: errors.append(f"console.error: {m.text}") if m.type == "error" else None)

                resp = page.goto(SITE_URL, wait_until="networkidle", timeout=45000)
                assert resp is not None and resp.status == 200, f"página pública não respondeu 200 (status={resp.status if resp else None})"
                log(f"OK página pública respondeu HTTP {resp.status}: {SITE_URL}")

                title = page.title()
                assert "IRCraft" in title, f"título inesperado: {title!r}"
                assert page.is_visible("#connect-ws"), "campo de URL WebSocket não apareceu no site publicado"
                assert not page.is_visible("#connect-host"), "campo TCP apareceu no site publicado"
                assert "Ergo Testnet" in page.inner_text("#preset-row-browser"), "preset Ergo Testnet ausente no site publicado"
                log(f"OK título {title!r}; tela de conexão do site com campo wss e preset Ergo Testnet")

                required = ["styles.css", "js/app.js", "js/site-mode.js", "assets/logo.svg",
                            "src/browser/browserClient.js", "src/core/ircWebSocketConnection.js",
                            "src/core/ircSession.js", "src/core/commandRouter.js",
                            "src/core/builtinCommands.js", "src/scripts/scriptHost.js"]
                loaded = {u: s for u, s in responses.items() if u.startswith(SITE_URL)}
                for suffix in required:
                    matches = [s for u, s in loaded.items() if u.split("?")[0].endswith("/" + suffix) or u.endswith(suffix)]
                    assert matches, f"asset não carregado: {suffix} (carregados: {sorted(loaded)})"
                    assert matches[0] == 200, f"asset {suffix} respondeu {matches[0]}"
                bad = {u: s for u, s in loaded.items() if s >= 400}
                assert not bad, f"assets com erro HTTP: {bad}"
                assert not failures, f"requisições falharam: {failures}"
                log(f"OK {len(loaded)} recursos do site carregados com HTTP 200, sem 404 nem falha de rede")
                extra_assets = ["assets/logo-devtp.svg", "assets/bg-demo.png", "assets/bg-demo.webm"]
                for suffix in extra_assets:
                    resp_asset = page.request.get(urljoin(SITE_URL, suffix))
                    assert resp_asset.status == 200, f"asset v2.1 {suffix} respondeu {resp_asset.status}"
                log("OK assets v2.1 (logo DevTopia, imagem e vídeo de fundo) respondem HTTP 200")
                page.screenshot(path=str(RESULTS / "published-home.png"))
                log("OK captura published-home.png")

                ws_url = "wss://testnet.ergo.chat/webirc"
                alice_nick = f"irP{RUN}"
                bob_nick = f"irQ{RUN}"
                alice_new = f"irP{RUN}2"
                channel = f"#ircraft-pub-{RUN}"
                ctx_b = browser.new_context(viewport={"width": 1440, "height": 950}, locale="pt-BR")
                bob = ctx_b.new_page()
                errors_b = []
                bob.on("pageerror", lambda e: errors_b.append(f"pageerror: {e}"))
                bob.on("console", lambda m: errors_b.append(f"console.error: {m.text}") if m.type == "error" else None)
                bob.goto(SITE_URL, wait_until="networkidle", timeout=45000)

                connect_ws(page, ws_url, alice_nick, channel)
                wait_text(page, "#own-nick", alice_nick, timeout=30000)
                connect_ws(bob, ws_url, bob_nick, channel)
                wait_text(bob, "#own-nick", bob_nick, timeout=30000)
                wait_text(page, "#members-content", bob_nick, timeout=25000)
                wait_text(bob, "#members-content", alice_nick, timeout=25000)
                log(f"OK dois clientes conectados pelo site publicado via wss:// no Ergo Testnet ({alice_nick}, {bob_nick}, {channel})")

                msg = f"olá do site publicado {RUN}"
                send_message(page, msg)
                wait_text(page, "#messages", msg, timeout=20000)
                wait_text(bob, "#messages", msg, timeout=20000)
                log("OK mensagem de canal entregue entre os dois navegadores")

                topic = f"Tópico publicado IRCraft {RUN}"
                send_message(page, f"/topic {topic}")
                wait_text(page, "#buffer-topic", topic, timeout=20000)
                wait_text(bob, "#buffer-topic", topic, timeout=20000)
                log("OK tópico propagado aos dois clientes")

                pm = f"privado do site publicado {RUN}"
                send_message(page, f"/msg {bob_nick} {pm}")
                open_query(bob, alice_nick)
                wait_text(bob, "#messages", pm, timeout=20000)
                reply = f"resposta privada publicada {RUN}"
                send_message(bob, reply)
                wait_text(page, "#messages", reply, timeout=20000)
                log("OK mensagens privadas nos dois sentidos")

                page.click("#btn-nick")
                page.wait_for_selector("#nick-form", state="visible", timeout=8000)
                page.fill("#nick-input", alice_new)
                page.click("#nick-form button[type=submit]")
                wait_text(page, "#own-nick", alice_new, timeout=20000)
                wait_text(bob, "#members-content", alice_new, timeout=20000)
                log(f"OK troca de nick {alice_nick} -> {alice_new} refletida no outro cliente")

                page.click(f'.buffer-item[data-buffer-id="{channel.lower()}"]')
                wait_buffer_title(page, channel)
                wait_text(page, "#members-content", bob_nick)
                page.screenshot(path=str(RESULTS / "published-connected.png"))
                log("OK captura published-connected.png")

                bob.click(f'.buffer-item[data-buffer-id="{channel.lower()}"]')
                wait_buffer_title(bob, channel)
                bob.screenshot(path=str(RESULTS / "published-ergo.png"))
                log("OK captura published-ergo.png")

                page.click("#btn-disconnect")
                bob.click("#btn-disconnect")
                page.wait_for_selector("#connect-form", state="visible", timeout=12000)
                bob.wait_for_selector("#connect-form", state="visible", timeout=12000)
                log("OK desconexão dos dois clientes")

                if errors or errors_b:
                    log("AVISO erros de console/página: " + " | ".join((errors + errors_b)[:6]))
                else:
                    log("OK nenhum erro de console ou de página")

                ctx_a.close()
                ctx_b.close()
                log("RESULTADO: SITE PUBLICADO VERIFICADO")
            finally:
                browser.close()
    except Exception as exc:
        log(f"RESULTADO: VERIFICAÇÃO FALHOU: {type(exc).__name__}: {exc}")
        save_log()
        raise
    finally:
        save_log()


if __name__ == "__main__":
    main()
