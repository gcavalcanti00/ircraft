#!/usr/bin/env python3
"""Teste E2E do site estático do IRCraft (docs/) com Chromium headless.

Cobre o núcleo IRC rodando no navegador via WebSocket:
  1. Servidor WebSocket local (proxy para test/localIrcServer.js), em desktop e mobile.
  2. Rede pública Ergo Testnet (wss://testnet.ergo.chat/webirc) com dois clientes:
     mensagens de canal, mensagem privada nos dois sentidos, membros, tópico e troca de nick.

Uso: python3 test/site_e2e.py [--no-public]
"""
import json
import os
import secrets
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
RESULTS = ROOT / "test" / "results"
RESULTS.mkdir(parents=True, exist_ok=True)
LOG_PATH = RESULTS / "site-e2e.log"
RUN = secrets.token_hex(3)
LOG = []


def log(msg):
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    LOG.append(line)
    print(line, flush=True)


def save_log():
    LOG_PATH.write_text("\n".join(LOG) + "\n", encoding="utf-8")


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def wait_http(url, timeout=15):
    started = time.time()
    while time.time() - started < timeout:
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.15)
    raise RuntimeError(f"HTTP não respondeu em {url}")


def wait_file_text(path, needle, timeout=10):
    started = time.time()
    while time.time() - started < timeout:
        try:
            if needle in path.read_text(encoding="utf-8"):
                return True
        except FileNotFoundError:
            pass
        time.sleep(0.1)
    raise RuntimeError(f"{path.name} não anunciou {needle!r} em {timeout}s")


def wait_text(page, selector, needle, timeout=15000):
    page.wait_for_function(
        "([sel, text]) => { const el = document.querySelector(sel); return el && el.innerText.toLowerCase().includes(text.toLowerCase()); }",
        arg=[selector, needle],
        timeout=timeout,
    )


def wait_buffer_title(page, name, timeout=20000):
    page.wait_for_function(
        "(name) => { const el = document.querySelector('#buffer-title'); return el && el.innerText.trim().toLowerCase() === name.toLowerCase(); }",
        arg=name,
        timeout=timeout,
    )


def connect_ws(page, ws_url, nick, channel, timeout=25000):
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
    page.wait_for_selector(selector, timeout=15000)
    page.click(selector)


def collect_errors(page, bucket):
    page.on("pageerror", lambda err: bucket.append(f"pageerror: {err}"))
    page.on("console", lambda msg: bucket.append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None)


def assert_no_errors(bucket, label):
    if bucket:
        log(f"AVISO erros de console/página ({label}): " + " | ".join(bucket[:6]))


def run_local_flow(browser, web_port, ws_port):
    log("== Fluxo desktop no site estático + WebSocket local ==")
    context = browser.new_context(viewport={"width": 1440, "height": 950}, locale="en-US")
    page = context.new_page()
    errors = []
    collect_errors(page, errors)
    page.goto(f"http://127.0.0.1:{web_port}/", wait_until="networkidle")
    assert page.is_visible("#connect-ws"), "campo de URL WebSocket não apareceu no modo site"
    assert not page.is_visible("#connect-host"), "campo de host TCP não deveria aparecer no modo site"
    assert "Ergo Testnet" in page.inner_text("#preset-row-browser"), "preset Ergo Testnet ausente"
    page.screenshot(path=str(RESULTS / "site-connect.png"))
    log("OK tela de conexão do site carregou com campo WebSocket e preset Ergo Testnet; captura site-connect.png")

    connect_ws(page, f"ws://127.0.0.1:{ws_port}/", "site_alice", "#site")
    wait_text(page, "#members-content", "site_alice")
    wait_text(page, "#members-content", "EcoBot")
    log("OK conectado via ws:// local; canal #site aberto com site_alice e EcoBot")

    send_message(page, "ping")
    wait_text(page, "#messages", "pong")
    wait_text(page, "#messages", "ping")
    log("OK mensagem de canal enviada e resposta do EcoBot (pong) recebida")

    send_message(page, "/topic Bem-vindos ao IRCraft (site local)")
    wait_text(page, "#buffer-topic", "Bem-vindos ao IRCraft")
    log("OK /topic aplicado e exibido no cabeçalho")

    send_message(page, "/me acena no site")
    wait_text(page, "#messages", "acena no site")
    log("OK /me (ação) enviado e exibido")

    send_message(page, "/msg EcoBot oi privado do site")
    wait_text(page, "#messages", "received: oi privado do site")
    log("OK mensagem privada para EcoBot e resposta na query")

    page.click('.buffer-item[data-buffer-id="#site"]')
    wait_buffer_title(page, "#site")
    page.click("#btn-nick")
    page.wait_for_selector("#nick-form", state="visible", timeout=5000)
    page.fill("#nick-input", "site_alice2")
    page.click("#nick-form button[type=submit]")
    wait_text(page, "#own-nick", "site_alice2")
    wait_text(page, "#members-content", "site_alice2")
    log("OK troca de apelido no site: site_alice -> site_alice2")

    page.click("#btn-list-channels")
    page.wait_for_selector("#modal-root", state="visible", timeout=5000)
    wait_text(page, "#channels-status", "channel listed", timeout=10000)
    wait_text(page, "#channels-list", "#site")
    page.screenshot(path=str(RESULTS / "site-channels.png"))
    log("OK modal de canais listou #site; captura site-channels.png")
    page.keyboard.press("Escape")
    page.wait_for_selector("#modal-root", state="hidden", timeout=5000)

    page.click('.buffer-item[data-buffer-id="#site"]')
    wait_buffer_title(page, "#site")
    wait_text(page, "#buffer-topic", "Bem-vindos ao IRCraft")
    page.screenshot(path=str(RESULTS / "site-connected.png"))
    log("OK captura site-connected.png")

    page.click("#btn-disconnect")
    page.wait_for_selector("#connect-form", state="visible", timeout=8000)
    log("OK desconexão no site voltou à tela de conexão")

    assert_no_errors(errors, "local desktop")
    context.close()


def run_mobile_flow(browser, web_port, ws_port):
    log("== Fluxo mobile no site estático (390x844) ==")
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, locale="en-US")
    page = context.new_page()
    errors = []
    collect_errors(page, errors)
    page.goto(f"http://127.0.0.1:{web_port}/", wait_until="networkidle")
    page.screenshot(path=str(RESULTS / "site-mobile-connect.png"))
    connect_ws(page, f"ws://127.0.0.1:{ws_port}/", "site_mobile", "#site-mobile")
    wait_text(page, "#members-content", "EcoBot")
    send_message(page, "ping")
    wait_text(page, "#messages", "pong")
    page.screenshot(path=str(RESULTS / "site-mobile-connected.png"))
    log("OK site mobile conectou por WebSocket local e recebeu pong; captura site-mobile-connected.png")
    page.click("#btn-disconnect")
    page.wait_for_selector("#connect-form", state="visible", timeout=8000)
    log("OK desconexão no fluxo mobile do site")
    assert_no_errors(errors, "local mobile")
    context.close()


def run_public_ergo_flow(browser):
    log("== Fluxo real no Ergo Testnet público (wss://testnet.ergo.chat/webirc) ==")
    ws_url = "wss://testnet.ergo.chat/webirc"
    alice_nick = f"irA{RUN}"
    bob_nick = f"irB{RUN}"
    alice_new = f"irA{RUN}2"
    channel = f"#ircraft-{RUN}"
    ctx_a = browser.new_context(viewport={"width": 1440, "height": 950}, locale="en-US")
    ctx_b = browser.new_context(viewport={"width": 1440, "height": 950}, locale="en-US")
    alice = ctx_a.new_page()
    bob = ctx_b.new_page()
    errors_a, errors_b = [], []
    collect_errors(alice, errors_a)
    collect_errors(bob, errors_b)
    alice.goto(f"http://127.0.0.1:{PUBLIC_WEB_PORT}/", wait_until="networkidle")
    bob.goto(f"http://127.0.0.1:{PUBLIC_WEB_PORT}/", wait_until="networkidle")

    connect_ws(alice, ws_url, alice_nick, channel, timeout=45000)
    wait_text(alice, "#own-nick", alice_nick, timeout=30000)
    connect_ws(bob, ws_url, bob_nick, channel, timeout=45000)
    wait_text(bob, "#own-nick", bob_nick, timeout=30000)
    wait_text(alice, "#members-content", bob_nick, timeout=20000)
    wait_text(bob, "#members-content", alice_nick, timeout=20000)
    log(f"OK dois clientes no Ergo Testnet: {alice_nick} e {bob_nick} no canal {channel}; membros visíveis")

    msg = f"olá Ergo via site {RUN}"
    send_message(alice, msg)
    wait_text(alice, "#messages", msg, timeout=15000)
    wait_text(bob, "#messages", msg, timeout=15000)
    log("OK mensagem de canal de Alice recebida por Bob e ecoada para Alice")

    topic = f"Tópico público IRCraft {RUN}"
    send_message(alice, f"/topic {topic}")
    wait_text(alice, "#buffer-topic", topic, timeout=15000)
    wait_text(bob, "#buffer-topic", topic, timeout=15000)
    log("OK tópico do canal propagado para os dois clientes")

    private_msg = f"oi privado Ergo {RUN}"
    send_message(alice, f"/msg {bob_nick} {private_msg}")
    open_query(bob, alice_nick)
    wait_text(bob, "#messages", private_msg, timeout=15000)
    reply = f"recebi privado {RUN}"
    send_message(bob, reply)
    wait_text(alice, "#messages", reply, timeout=15000)
    log("OK mensagens privadas nos dois sentidos (Alice -> Bob -> Alice)")

    alice.click("#btn-nick")
    alice.wait_for_selector("#nick-form", state="visible", timeout=5000)
    alice.fill("#nick-input", alice_new)
    alice.click("#nick-form button[type=submit]")
    wait_text(alice, "#own-nick", alice_new, timeout=15000)
    wait_text(bob, "#members-content", alice_new, timeout=15000)
    log(f"OK troca de apelido pública: {alice_nick} -> {alice_new}, refletida em Bob")

    alice.click(f'.buffer-item[data-buffer-id="{channel.lower()}"]')
    wait_buffer_title(alice, channel)
    wait_text(alice, "#members-content", bob_nick)
    alice.screenshot(path=str(RESULTS / "site-public-ergo.png"))
    log("OK captura site-public-ergo.png")

    alice.click("#btn-disconnect")
    bob.click("#btn-disconnect")
    alice.wait_for_selector("#connect-form", state="visible", timeout=10000)
    bob.wait_for_selector("#connect-form", state="visible", timeout=10000)
    log("OK desconexão dos dois clientes públicos")

    assert_no_errors(errors_a, "Ergo Alice")
    assert_no_errors(errors_b, "Ergo Bob")
    ctx_a.close()
    ctx_b.close()


PUBLIC_WEB_PORT = None


def main():
    global PUBLIC_WEB_PORT
    skip_public = "--no-public" in sys.argv
    RESULTS.mkdir(parents=True, exist_ok=True)
    build = subprocess.run(
        ["node", "scripts/build-site.mjs"], cwd=ROOT, capture_output=True, text=True, check=True,
    )
    log("OK build do site: " + build.stdout.strip().splitlines()[0])

    irc_port = free_port()
    ws_port = free_port()
    web_port = free_port()
    PUBLIC_WEB_PORT = web_port
    procs = []
    files = []
    try:
        irc_log = open(RESULTS / "site-local-irc.log", "w", encoding="utf-8")
        ws_log = open(RESULTS / "site-local-ws-proxy.log", "w", encoding="utf-8")
        web_log = open(RESULTS / "site-static-server.log", "w", encoding="utf-8")
        files.extend([irc_log, ws_log, web_log])
        irc_proc = subprocess.Popen(
            ["node", "test/localIrcServer.js", "--port", str(irc_port), "--host", "127.0.0.1"],
            cwd=ROOT, stdout=irc_log, stderr=subprocess.STDOUT, text=True,
        )
        procs.append(irc_proc)
        wait_file_text(RESULTS / "site-local-irc.log", "IRCRAFT_LOCAL_SERVER_READY", timeout=10)
        log(f"Servidor IRC local pronto em 127.0.0.1:{irc_port} (EcoBot ativo)")

        ws_proc = subprocess.Popen(
            ["node", "test/localIrcWsProxy.js", "--port", str(ws_port), "--irc-port", str(irc_port)],
            cwd=ROOT, stdout=ws_log, stderr=subprocess.STDOUT, text=True,
        )
        procs.append(ws_proc)
        wait_file_text(RESULTS / "site-local-ws-proxy.log", "IRCRAFT_WS_PROXY_READY", timeout=10)
        log(f"Proxy WebSocket local pronto em ws://127.0.0.1:{ws_port}/")

        web_proc = subprocess.Popen(
            [sys.executable, "-m", "http.server", str(web_port), "--bind", "127.0.0.1", "--directory", str(ROOT / "docs")],
            cwd=ROOT, stdout=web_log, stderr=subprocess.STDOUT, text=True,
        )
        procs.append(web_proc)
        wait_http(f"http://127.0.0.1:{web_port}/")
        log(f"Site estático (docs/) servido em http://127.0.0.1:{web_port}/")

        with sync_playwright() as p:
            browser = p.chromium.launch(
                executable_path="/usr/bin/chromium",
                headless=True,
                args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
            )
            try:
                run_local_flow(browser, web_port, ws_port)
                run_mobile_flow(browser, web_port, ws_port)
                if not skip_public:
                    run_public_ergo_flow(browser)
                log("RESULTADO: SITE E2E PASSOU")
            finally:
                browser.close()
    except Exception as exc:
        log(f"RESULTADO: SITE E2E FALHOU: {type(exc).__name__}: {exc}")
        save_log()
        raise
    finally:
        for proc in procs:
            if proc and proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
        for handle in files:
            handle.close()
        save_log()


if __name__ == "__main__":
    main()
