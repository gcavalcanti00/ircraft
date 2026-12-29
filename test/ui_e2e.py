#!/usr/bin/env python3
"""Teste E2E da interface web do IRCraft com Chromium headless (Playwright Python).

Sobe um servidor IRC local (com bot EchoBot) e o servidor HTTP do IRCraft em
portas livres, exercita a interface em desktop e mobile e, opcionalmente,
faz um fluxo real contra irc.libera.chat (TLS 6697).

Uso: python3 test/ui_e2e.py [--no-libera]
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

from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeoutError

ROOT = Path(__file__).resolve().parent.parent
RESULTS = ROOT / "test" / "results"
RESULTS.mkdir(parents=True, exist_ok=True)
LOG_PATH = RESULTS / "ui-e2e.log"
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
                    return json.loads(r.read().decode())
        except Exception:
            time.sleep(0.15)
    raise RuntimeError(f"HTTP não respondeu em {url}")


def wait_text(page, selector, needle, timeout=15000):
    page.wait_for_function(
        "([sel, text]) => { const el = document.querySelector(sel); return el && el.innerText.toLowerCase().includes(text.toLowerCase()); }",
        arg=[selector, needle],
        timeout=timeout,
    )


def connect_form(page, host, port, nick, channel, tls, timeout=20000):
    page.wait_for_selector("#connect-form", state="visible", timeout=timeout)
    page.fill("#connect-host", host)
    page.fill("#connect-port", str(port))
    if tls:
        if not page.is_checked("#connect-tls"):
            page.check("#connect-tls")
    else:
        if page.is_checked("#connect-tls"):
            page.uncheck("#connect-tls")
    page.fill("#connect-nick", nick)
    page.fill("#connect-channel", channel)
    page.click("#connect-submit")
    page.wait_for_selector("#workspace", state="visible", timeout=timeout)


def send_message(page, text):
    page.fill("#composer-input", text)
    page.press("#composer-input", "Enter")


def run_local_flow(browser, app_port, irc_port):
    log("== Fluxo desktop local (texto puro, EcoBot) ==")
    context = browser.new_context(viewport={"width": 1440, "height": 950}, locale="en-US")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
    page.on("console", lambda msg: errors.append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None)
    page.goto(f"http://127.0.0.1:{app_port}/", wait_until="networkidle")
    page.screenshot(path=str(RESULTS / "ui-connect.png"))
    log(f"OK tela de conexão carregada; captura ui-connect.png")

    connect_form(page, "127.0.0.1", irc_port, "ui_alice", "#ui", tls=False)
    wait_text(page, "#conn-status-label", "Connected")
    wait_text(page, "#buffer-title", "#ui")
    wait_text(page, "#members-content", "ui_alice")
    wait_text(page, "#members-content", "EcoBot")
    log("OK conectado ao servidor local; canal #ui aberto com ui_alice e EcoBot na lista de membros")

    send_message(page, "ping")
    wait_text(page, "#messages", "pong")
    wait_text(page, "#messages", "ping")
    log("OK mensagem enviada ao canal e resposta do EcoBot (pong) recebida")

    send_message(page, "/topic Bem-vindos ao IRCraft (teste local)")
    wait_text(page, "#buffer-topic", "Bem-vindos ao IRCraft")
    wait_text(page, "#members-content", "Bem-vindos ao IRCraft")
    log("OK /topic aplicado e exibido no cabeçalho e no painel do canal")

    send_message(page, "/me acena para o canal")
    wait_text(page, "#messages", "acena para o canal")
    log("OK /me (ação) enviado e exibido")

    page.screenshot(path=str(RESULTS / "ui-connected.png"))
    log("OK captura ui-connected.png")

    # Lista de canais do servidor.
    page.click("#btn-list-channels")
    page.wait_for_selector("#modal-root", state="visible", timeout=5000)
    wait_text(page, "#channels-status", "channel listed", timeout=10000)
    wait_text(page, "#channels-list", "#ui")
    page.screenshot(path=str(RESULTS / "ui-channels.png"))
    log("OK modal de canais listou #ui; captura ui-channels.png")
    page.keyboard.press("Escape")
    page.wait_for_selector("#modal-root", state="hidden", timeout=5000)

    # Troca de apelido.
    page.click("#btn-nick")
    page.wait_for_selector("#nick-form", state="visible", timeout=5000)
    page.fill("#nick-input", "ui_alice2")
    page.click("#nick-form button[type=submit]")
    wait_text(page, "#own-nick", "ui_alice2")
    wait_text(page, "#members-content", "ui_alice2")
    log("OK troca de apelido pela interface: ui_alice -> ui_alice2")

    # Mensagem privada via comando /msg: o EcoBot responde no buffer de query.
    send_message(page, "/msg EcoBot oi privado")
    wait_text(page, "#messages", "received: oi privado")
    log("OK mensagem privada para EcoBot e resposta recebida na query")

    # Desconexão.
    page.click("#btn-disconnect")
    page.wait_for_selector("#connect-form", state="visible", timeout=8000)
    log("OK desconexão pela interface retornou à tela de conexão")

    if errors:
        log("AVISO erros de console/página durante o fluxo desktop: " + " | ".join(errors[:5]))
    context.close()


def run_mobile_flow(browser, app_port, irc_port):
    log("== Fluxo mobile local (390x844) ==")
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, locale="en-US")
    page = context.new_page()
    page.goto(f"http://127.0.0.1:{app_port}/", wait_until="networkidle")
    page.screenshot(path=str(RESULTS / "ui-mobile-connect.png"))
    connect_form(page, "127.0.0.1", irc_port, "ui_mobile", "#ui-mobile", tls=False)
    wait_text(page, "#conn-status-label", "Connected")
    wait_text(page, "#buffer-title", "#ui-mobile")
    wait_text(page, "#members-content", "EcoBot")
    send_message(page, "ping")
    wait_text(page, "#messages", "pong")
    page.screenshot(path=str(RESULTS / "ui-mobile-connected.png"))
    log("OK fluxo mobile conectado com mensagens; captura ui-mobile-connected.png")
    page.click("#btn-sidebar-toggle")
    page.wait_for_selector("#sidebar", state="visible", timeout=5000)
    page.wait_for_timeout(500)
    page.screenshot(path=str(RESULTS / "ui-mobile-sidebar.png"))
    log("OK gaveta lateral mobile aberta; captura ui-mobile-sidebar.png")
    page.click("#btn-sidebar-toggle")
    page.click("#btn-disconnect")
    page.wait_for_selector("#connect-form", state="visible", timeout=8000)
    log("OK desconexão no fluxo mobile")
    context.close()


def run_libera_flow(browser, app_port):
    log("== Fluxo real Libera.Chat TLS pela interface ==")
    context = browser.new_context(viewport={"width": 1440, "height": 950}, locale="en-US")
    page = context.new_page()
    page.goto(f"http://127.0.0.1:{app_port}/", wait_until="networkidle")
    nick = f"uir{RUN}"
    channel = f"#ircraft-ui-{RUN}"
    connect_form(page, "irc.libera.chat", 6697, nick, channel, tls=True, timeout=40000)
    wait_text(page, "#conn-status-label", "Connected", timeout=40000)
    wait_text(page, "#buffer-title", channel, timeout=20000)
    wait_text(page, "#members-content", nick, timeout=20000)
    log(f"OK conectado via TLS a irc.libera.chat:6697 como {nick}, no canal {channel}")

    msg = f"olá Libera via IRCraft {RUN}"
    send_message(page, msg)
    wait_text(page, "#messages", msg, timeout=15000)
    wait_text(page, "#messages", "you", timeout=15000)
    log("OK mensagem enviada ao canal real e ecoada de volta pelo servidor")

    topic = f"IRCraft UI selftest {RUN}"
    send_message(page, f"/topic {topic}")
    wait_text(page, "#buffer-topic", topic, timeout=15000)
    log("OK /topic aplicado no canal real")

    page.screenshot(path=str(RESULTS / "ui-libera.png"))
    log("OK captura ui-libera.png")

    page.click("#btn-disconnect")
    page.wait_for_selector("#connect-form", state="visible", timeout=10000)
    log("OK desconexão do Libera pela interface")
    context.close()


def main():
    skip_libera = "--no-libera" in sys.argv
    irc_port = free_port()
    app_port = free_port()
    irc_proc = None
    app_proc = None
    irc_out = open(RESULTS / "ui-local-irc-server.log", "w", encoding="utf-8")
    app_out = open(RESULTS / "ui-app-server.log", "w", encoding="utf-8")
    try:
        irc_proc = subprocess.Popen(
            ["node", "test/localIrcServer.js", "--port", str(irc_port), "--host", "127.0.0.1"],
            cwd=ROOT, stdout=irc_out, stderr=subprocess.STDOUT, text=True,
        )
        # Espera o servidor local anunciar que está pronto.
        ready = False
        started = time.time()
        while time.time() - started < 10:
            if irc_proc.poll() is not None:
                raise RuntimeError("Servidor IRC local encerrou antes de ficar pronto")
            if "IRCRAFT_LOCAL_SERVER_READY" in (RESULTS / "ui-local-irc-server.log").read_text(encoding="utf-8"):
                ready = True
                break
            time.sleep(0.1)
        if not ready:
            raise RuntimeError("Servidor IRC local não ficou pronto em 10s")
        log(f"Servidor IRC local pronto em 127.0.0.1:{irc_port} (EcoBot ativo)")

        env = dict(os.environ, PORT=str(app_port), HOST="127.0.0.1")
        app_proc = subprocess.Popen(["node", "server.js"], cwd=ROOT, env=env, stdout=app_out, stderr=subprocess.STDOUT, text=True)
        health = wait_http(f"http://127.0.0.1:{app_port}/api/health")
        if not health.get("ok"):
            raise RuntimeError(f"/api/health inesperado: {health}")
        log(f"IRCraft HTTP pronto em http://127.0.0.1:{app_port} (health ok, versão {health.get('version')})")

        with sync_playwright() as p:
            browser = p.chromium.launch(
                executable_path="/usr/bin/chromium",
                headless=True,
                args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
            )
            try:
                run_local_flow(browser, app_port, irc_port)
                run_mobile_flow(browser, app_port, irc_port)
                if not skip_libera:
                    try:
                        run_libera_flow(browser, app_port)
                    except Exception as exc:
                        log(f"FALHA no fluxo Libera pela interface: {exc}")
                        raise
                log("RESULTADO: UI E2E PASSOU")
            finally:
                browser.close()
    except Exception as exc:
        log(f"RESULTADO: UI E2E FALHOU: {type(exc).__name__}: {exc}")
        save_log()
        raise
    finally:
        for proc in (app_proc, irc_proc):
            if proc and proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
        irc_out.close()
        app_out.close()
        save_log()


if __name__ == "__main__":
    main()
