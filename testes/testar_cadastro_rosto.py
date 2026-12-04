#!/usr/bin/env python3
"""Teste do cadastro de funcionário em DUAS telas (dados → rosto) num celular estreito (360×640), com câmera de mentira e detecção simulada:
  • a tela de dados NÃO tem câmera; a do rosto não tem formulário;
  • nada se mexe de lugar durante a captura (câmera, frase e botão ficam parados) e a página não rola nem vaza para o lado;
  • cadastro normal (6 capturas) e cadastro de quem usa óculos (6 sem óculos + 2 com óculos).
Requer:  pip install playwright && playwright install chromium        Uso:  python testes/testar_cadastro_rosto.py"""
import json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import testar_api as T
from playwright.sync_api import sync_playwright

passou = falhou = 0
def ok(nome, cond, detalhe=''):
    global passou, falhou
    passou += bool(cond); falhou += (not cond)
    print(('  OK     ' if cond else '  FALHOU ') + nome + ('' if cond else f'  {detalhe}'))

MOCK = """
(semente) => {
  const F = window.TimeTrack.Facial;
  F.carregar = async () => {}; F._esperarVideo = async () => {};
  F._quadro = async () => { await new Promise(r => setTimeout(r, 15)); };
  const base = Array.from({ length: 128 }, (_, i) => Math.sin((i + 1) * semente) * 0.1);
  F._ler = async (video, m, descritor) => ({ ok: true, dica: '', yaw: 0.5,
    r: { descriptor: descritor ? base.map(x => x + (Math.random() - 0.5) * 0.004) : undefined, detection: { score: 0.99 } } });
}
"""
# mede a posição de cada peça da tela a cada 60 ms
AMOSTRA = """
() => { window.__pos = []; const q = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.top * 2) / 2, Math.round(r.height * 2) / 2]; };
  window.__t = setInterval(() => window.__pos.push({ cam: q('.camera-area'), msg: q('#status-facial'), area: q('.area-acao'), larg: document.documentElement.scrollWidth, alt: document.documentElement.scrollHeight, y: window.scrollY }), 60); }
"""

def estavel(pos, chave, i):
    vals = [p[chave][i] for p in pos if p.get(chave)]
    return bool(vals) and max(vals) - min(vals) <= 0.5

def main():
    S = T.Servidor('cadrosto', env={'TIMETRACK_VERIFICAR_EMAIL_CADASTRO': 'nao'}); S.iniciar()
    base_url = f'http://127.0.0.1:{T.PORTA}/'
    try:
        ec = T.Cli()
        s, d = ec.post('/api/cadastro', {'tipo': 'empresa', 'nome': 'Empresa R', 'email': 'empresa.r@teste.com', 'senha': 'SenhaBoa#2026', 'aceite': True})
        cod = ec.get('/api/eu')[1]['empresa']['codigo']
        with sync_playwright() as p:
            nav = p.chromium.launch(args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
            ctx = nav.new_context(viewport={'width': 360, 'height': 640}, is_mobile=True, has_touch=True, locale='pt-BR', permissions=['camera'])
            pg = ctx.new_page(); problemas = []
            pg.on('console', lambda m: problemas.append(f'[{m.type}] {m.text}') if m.type == 'error' and 'status of 4' not in m.text else None)
            pg.on('pageerror', lambda e: problemas.append(f'[pageerror] {e}'))

            def preencher(nome, email, semente):
                pg.goto('about:blank'); pg.goto(base_url + '#/cadastro'); pg.wait_for_selector('#passo-perfil'); pg.evaluate(MOCK, semente)
                pg.click('[data-perfil=funcionario]'); pg.wait_for_selector('#cad-senha')
                pg.fill('#cad-nome', nome); pg.fill('#cad-email', email); pg.fill('#cad-senha', 'SenhaBoa#2026'); pg.fill('#cad-codigo', cod)
                pg.check('#cad-aceite'); pg.check('#cad-aceite-bio')

            print('A) Tela de dados e tela do rosto são separadas')
            preencher('Ana R', 'ana.r@teste.com', 1.0)
            ok('a tela de dados não tem câmera', pg.locator('video').count() == 0)
            ok('o botão leva ao passo do rosto', 'rosto' in pg.inner_text('#botao-criar').lower())
            pg.click('#botao-criar'); pg.wait_for_selector('#status-facial'); pg.wait_for_selector('#botao-acao:not([disabled])', timeout=20000)
            ok('a tela do rosto abriu em #/cadastro-rosto', pg.evaluate('location.hash') == '#/cadastro-rosto')
            ok('a tela do rosto não tem formulário nem campos de texto', pg.locator('input[type=text], input[type=email], input[type=password]').count() == 0)
            ok('a conta ainda NÃO foi criada (só depois do rosto)', T.consulta(S.banco, "SELECT COUNT(*) FROM usuarios WHERE email='ana.r@teste.com'")[0] == 0)
            ok('a página está travada (sem rolagem) e sem vazar para o lado', pg.evaluate("document.documentElement.classList.contains('travado') && document.documentElement.scrollWidth <= innerWidth"))
            ok('as dicas curtas aparecem (óculos, luz, só você)', all(t in pg.inner_text('.dicas') for t in ['óculos', 'luz', 'Só você']))
            box = pg.evaluate("(() => { const r = document.querySelector('#botao-acao').getBoundingClientRect(); return [r.top, r.bottom]; })()")
            ok('o botão cabe na tela do celular (360×640)', box[1] <= 640, str(box))

            print('B) Captura normal (6): nada se mexe de lugar')
            pg.evaluate(AMOSTRA); pg.click('#botao-acao')
            pg.wait_for_function("() => location.hash === '#/inicio'", timeout=30000)
            pos = pg.evaluate('() => { clearInterval(window.__t); return window.__pos; }')
            ok('amostrou a tela durante a captura', len(pos) > 10, str(len(pos)))
            ok('a câmera não muda de posição nem de tamanho', estavel(pos, 'cam', 0) and estavel(pos, 'cam', 1))
            ok('a frase de instrução não muda de posição nem de altura', estavel(pos, 'msg', 0) and estavel(pos, 'msg', 1))
            ok('a área do botão não muda de posição nem de altura', estavel(pos, 'area', 0) and estavel(pos, 'area', 1))
            ok('a página não rolou nem vazou para o lado', all(q['y'] == 0 and q['larg'] <= 360 for q in pos))
            n = len(json.loads(T.consulta(S.banco, "SELECT rostos FROM usuarios WHERE email='ana.r@teste.com'")[0]))
            ok('a conta foi criada com 6 capturas', n == 6, str(n))

            print('C) Quem usa óculos: 6 sem óculos + 2 com óculos')
            ctx.clear_cookies(); preencher('Bia R', 'bia.r@teste.com', 2.7)   # rosto diferente do da Ana (o servidor recusa o mesmo rosto em duas contas)
            pg.click('#botao-criar'); pg.wait_for_selector('#botao-acao:not([disabled])', timeout=20000)
            pg.check('.oculos-opcao input')
            ok('com "Uso óculos" o botão avisa que começa sem óculos', 'sem óculos' in pg.inner_text('#botao-acao').lower())
            pg.evaluate(AMOSTRA); pg.click('#botao-acao')
            pg.wait_for_function("() => /Coloque os óculos/.test(document.querySelector('#status-facial').textContent)", timeout=30000)
            ok('depois das 6 capturas pede para colocar os óculos', True)
            pg.wait_for_selector('#botao-acao:not([disabled])', timeout=10000)
            ok('as dicas passam a dizer "Com óculos"', 'Com óculos' in pg.inner_text('.dicas'))
            ok('a conta ainda não foi criada', T.consulta(S.banco, "SELECT COUNT(*) FROM usuarios WHERE email='bia.r@teste.com'")[0] == 0)
            pg.click('#botao-acao')
            try: pg.wait_for_function("() => location.hash === '#/inicio'", timeout=30000)
            except Exception: print('DEBUG:', pg.inner_text('#status-facial'), '|', pg.inner_text('.area-acao')[:200]); raise
            pos = pg.evaluate('() => { clearInterval(window.__t); return window.__pos; }')
            ok('câmera, frase e botão continuam parados nas duas rodadas', all(estavel(pos, k, i) for k in ('cam', 'msg', 'area') for i in (0, 1)))
            n = len(json.loads(T.consulta(S.banco, "SELECT rostos FROM usuarios WHERE email='bia.r@teste.com'")[0]))
            ok('a conta foi criada com 8 capturas (6 + 2 com óculos)', n == 8, str(n))

            print('D) Página recarregada no passo do rosto volta para os dados')
            ctx.clear_cookies(); pg.goto('about:blank'); pg.goto(base_url + '#/cadastro-rosto'); pg.wait_for_selector('#passo-perfil, #passo-dados, #cad-nome, #formulario-login', timeout=8000)
            ok('sem os dados do cadastro, não fica numa tela de câmera vazia', pg.locator('video').count() == 0)
            ok('nenhum erro de JavaScript no console', not problemas, '; '.join(problemas)[:300])
            nav.close()
    finally:
        S.parar()
    print(f'\n{passou} testes passaram, {falhou} falharam.')
    sys.exit(1 if falhou else 0)

if __name__ == '__main__':
    main()
