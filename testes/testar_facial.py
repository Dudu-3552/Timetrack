#!/usr/bin/env python3
"""Teste do reconhecimento facial na interface (Chromium via Playwright, câmera de mentira):
  A) prova de vida por giro da cabeça (máquina de estados, com a detecção simulada): quem não vira, vira só para um lado, vira para o lado
     errado, pisca no lugar ou troca de pessoa no meio NÃO passa;
  B) fluxo completo do ponto na tela (localização → giro → servidor): rosto certo registra, rosto diferente é recusado e NÃO há "confirmar com a senha";
  C) botão de mostrar/ocultar senha e política de privacidade.
Requer:  pip install playwright && playwright install chromium        Uso:  python testes/testar_facial.py"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import testar_api as T                       # reaproveita Servidor, Cli, cadastrar, rosto, captura, a_distancia
from playwright.sync_api import sync_playwright

passou = falhou = 0
def ok(nome, cond, detalhe=''):
    global passou, falhou
    passou += bool(cond); falhou += (not cond)
    print(('  OK     ' if cond else '  FALHOU ') + nome + ('' if cond else f'  {detalhe}'))

JS_CENARIO = """
async ({ cenario, base }) => {
  const F = window.TimeTrack.Facial;
  const realAgora = Date.now.bind(Date); let desloc = 0; Date.now = () => realAgora() + desloc;     // relógio acelerado: 90 s passam em instantes
  F.carregar = async () => {}; F._esperarVideo = async () => {};
  F._quadro = async () => { desloc += 400; await new Promise(r => setTimeout(r, 0)); };
  const outra = base.map(x => x + 0.1);                       // "outra pessoa": distância ≈ 1,1 (bem além de 0,4)
  const moldura = { dataset: {} }, etapas = [], textos = [];
  let ultimaEtapa = '';
  let giros = 0, quadrosLado = 0, ultimoLado = '';
  F._ler = async (video, m, descritor, pose) => {
    const lado = m.dataset.giro;
    if (pose === 'giro') {
      if (lado !== ultimoLado) { ultimoLado = lado; quadrosLado = 0; }
      quadrosLado++;
      if (quadrosLado < 3) return { ok: true, dica: '', yaw: 0.5, r: { landmarks: {} } };            // começa a virar devagar
      let yaw = 0.5;
      if (cenario === 'ok' || cenario === 'troca') yaw = lado === 'esquerda' ? 0.68 : 0.32;
      if (cenario === 'lado_errado') yaw = 0.68;                                                       // sempre para a esquerda
      if (cenario === 'um_lado') yaw = giros === 0 ? (lado === 'esquerda' ? 0.68 : 0.32) : 0.5;
      if (cenario === 'tremida') yaw = quadrosLado % 2 ? 0.68 : 0.32;                                  // oscila, nunca 2 quadros seguidos virado para o lado pedido
      if (cenario === 'ok' || cenario === 'troca' || cenario === 'lado_errado' || cenario === 'um_lado') { if (quadrosLado === 3) giros += (yaw !== 0.5 && ((lado === 'esquerda') === (yaw > 0.5))) ? 0.5 : 0; }
      return { ok: true, dica: '', yaw, r: { landmarks: {} } };
    }
    const depoisDoGiro = ultimaEtapa === 'confirmando';            // a verificação já passou pelo giro e voltou a olhar de frente
    const d = (cenario === 'troca' && depoisDoGiro) ? outra : base.map(x => x + (Math.random() - 0.5) * 0.004);
    return { ok: true, dica: '', yaw: 0.5, r: descritor ? { descriptor: d } : {} };
  };
  let resultado;
  try { resultado = await F.capturarComGiro({}, moldura, (m, e) => { textos.push(m); ultimaEtapa = e; if (!etapas.length || etapas[etapas.length - 1] !== e) etapas.push(e); }); }
  catch (e) { return { erro: e.message, etapas, textos: textos.slice(-3) }; }
  const lados = textos.filter(t => /ESQUERDA|DIREITA/.test(t)).map(t => /ESQUERDA/.test(t) ? 'esquerda' : 'direita');
  const ordem = lados.filter((l, i) => i === 0 || l !== lados[i - 1]);
  return { descritor: resultado && resultado.length, desvio: resultado ? Math.hypot(...resultado.map((x, i) => x - base[i])) : null, etapas, ordem };
}
"""

def main():
    S = T.Servidor('facial'); S.iniciar()
    base_url = f'http://127.0.0.1:{T.PORTA}/'
    try:
        # ---------- preparo pela API: empresa, local e dois funcionários ----------
        ec, s, d = T.cadastrar(S, 'empresa', 'empresa@teste.com', 'Empresa Teste')
        cod = ec.get('/api/eu')[1]['empresa']['codigo']
        ec.post('/api/locais', {'nome': 'Sede', 'endereco': 'Rua X', 'lat': -7.0949, 'lng': -41.4726, 'raio': 200})
        FA, FB = T.rosto('ana-facial'), T.rosto('bia-facial')
        T.cadastrar(S, 'funcionario', 'ana@teste.com', 'Ana Teste', codigo_empresa=cod, face=FA)
        T.cadastrar(S, 'funcionario', 'bia@teste.com', 'Bia Teste', codigo_empresa=cod, face=FB)

        with sync_playwright() as p:
            nav = p.chromium.launch(args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
            ctx = nav.new_context(viewport={'width': 420, 'height': 900}, locale='pt-BR', geolocation={'latitude': -7.0949, 'longitude': -41.4726, 'accuracy': 10},
                                  permissions=['geolocation', 'camera'])
            pg = ctx.new_page()
            problemas = []
            pg.on('console', lambda m: problemas.append(f'[{m.type}] {m.text}') if m.type == 'error' and 'status of 4' not in m.text else None)
            pg.on('pageerror', lambda e: problemas.append(f'[pageerror] {e}'))
            pg.goto(base_url); pg.wait_for_selector('#formulario-login')

            print('A) Prova de vida: virar a cabeça para os dois lados')
            base = [0.08 * ((i * 37) % 11 - 5) / 5 for i in range(128)]
            r = pg.evaluate(JS_CENARIO, {'cenario': 'ok', 'base': base})
            ok('virando para os dois lados e voltando, a verificação passa e devolve o descritor médio', r.get('descritor') == 128 and r['desvio'] < 0.2, str(r))
            ok('passa pelas etapas: enquadrar → virar → virar → confirmar', r['etapas'][:1] == ['procurando'] and 'giro1' in r['etapas'] and 'giro2' in r['etapas'] and r['etapas'][-1] == 'confirmando', str(r['etapas']))
            ok('pede os dois lados (um depois do outro)', sorted(r['ordem']) == ['direita', 'esquerda'] and len(r['ordem']) == 2, str(r['ordem']))
            primeiros = {pg.evaluate(JS_CENARIO, {'cenario': 'ok', 'base': base})['ordem'][0] for _ in range(14)}
            ok('a ordem dos lados é sorteada (não dá para decorar nem gravar um vídeo na ordem fixa)', primeiros == {'esquerda', 'direita'}, str(primeiros))
            for nome, cen in (('rosto parado (foto no lugar do rosto)', 'parada'), ('vira só para o lado errado', 'lado_errado'), ('vira só para um dos lados', 'um_lado'),
                              ('movimento tremido, sem virar de verdade', 'tremida'), ('troca de pessoa no meio da verificação', 'troca')):
                r = pg.evaluate(JS_CENARIO, {'cenario': cen, 'base': base})
                ok(f'{nome}: NÃO passa', 'erro' in r and not r.get('descritor'), str(r))

            print('\nB) Ponto na tela: localização → giro → servidor')
            def entrar(email):
                ctx.clear_cookies(); pg.goto('about:blank'); pg.goto(base_url); pg.wait_for_selector('#formulario-login')
                pg.fill('#login-email', email); pg.fill('#login-senha', 'SenhaBoa#2026'); pg.click('#botao-entrar')
                pg.wait_for_selector('#botao-ponto')
            STUB = """
              ({ desc }) => {
                const F = window.TimeTrack.Facial;
                F.carregar = async () => {};
                F.capturarComGiro = async (video, moldura, aoStatus) => {
                  const esperar = ms => new Promise(r => setTimeout(r, ms));
                  window.__passos = [];
                  aoStatus('Perfeito! Fique parado…', 'procurando'); await esperar(250);
                  moldura.dataset.giro = 'esquerda'; aoStatus('Agora vire a cabeça devagar para a sua ESQUERDA.', 'giro1'); window.__passos.push(['esquerda', getComputedStyle(moldura.querySelector('.seta-giro .e')).opacity]); await esperar(700);
                  window.__passos[0][1] = getComputedStyle(moldura.querySelector('.seta-giro .e')).opacity;
                  moldura.dataset.giro = 'direita'; aoStatus('Agora para o outro lado: vire a cabeça devagar para a sua DIREITA.', 'giro2'); await esperar(700);
                  window.__passos.push(['direita', getComputedStyle(moldura.querySelector('.seta-giro .d')).opacity]);
                  delete moldura.dataset.giro; aoStatus('Confirmando…', 'confirmando'); await esperar(200);
                  return desc;
                };
              }"""
            entrar('ana@teste.com')
            pg.evaluate(STUB, {'desc': T.captura(FA, 'ui1')})
            pg.click('#botao-ponto')
            pg.wait_for_selector('#status-facial', timeout=20000)
            pg.wait_for_function("() => /ESQUERDA/.test(document.querySelector('#status-facial').textContent)", timeout=10000)
            ok('a tela mostra "vire para a sua ESQUERDA" e a etapa Virar fica ativa', pg.locator('.etapas li.atual').inner_text() == 'Virar')
            pg.wait_for_function("() => parseFloat(getComputedStyle(document.querySelector('.seta-giro .e')).opacity) > 0.5", timeout=3000)
            ok('a seta da esquerda aparece na moldura', float(pg.evaluate("() => getComputedStyle(document.querySelector('.seta-giro .e')).opacity")) > 0.5)
            pg.wait_for_timeout(350)
            pg.screenshot(path='/tmp/ponto_giro_esq.png')
            pg.wait_for_function("() => /DIREITA/.test(document.querySelector('#status-facial').textContent)", timeout=10000)
            pg.wait_for_timeout(350)
            pg.wait_for_function("() => parseFloat(getComputedStyle(document.querySelector('.seta-giro .d')).opacity) > 0.5", timeout=3000)
            ok('depois pede a DIREITA, com a seta da direita', float(pg.evaluate("() => getComputedStyle(document.querySelector('.seta-giro .d')).opacity")) > 0.5)
            pg.screenshot(path='/tmp/ponto_giro_dir.png')
            pg.wait_for_selector('#registro-tipo', timeout=15000)
            ok('rosto certo: o ponto é registrado', pg.inner_text('#registro-tipo') == 'Entrada')
            ok('a tela do ponto não menciona piscar', 'pisc' not in pg.inner_text('main').lower())

            entrar('bia@teste.com')                                       # a Bia tenta bater o ponto mostrando o rosto da Ana
            pg.evaluate(STUB, {'desc': T.captura(FA, 'ui2')})
            pg.click('#botao-ponto')
            pg.wait_for_selector('#botao-acao', timeout=25000)
            txt = pg.inner_text('main')
            ok('rosto de outra pessoa: "Rosto não reconhecido" e só dá para tentar de novo', 'Rosto não reconhecido' in txt and pg.locator('#botao-acao').count() == 1)
            ok('NÃO existe mais "Confirmar com a senha"', pg.locator('#senha-ponto').count() == 0 and 'Confirmar com a senha' not in txt and 'Semelhança medida' not in txt, txt[:300])
            pg.screenshot(path='/tmp/ponto_recusado.png')

            print('\nB2) Celular estreito (320 px): nada vaza para o lado')
            pg.set_viewport_size({'width': 320, 'height': 640})
            entrar('ana@teste.com')
            pg.evaluate(STUB, {'desc': T.captura(FA, 'ui3')})
            pg.click('#botao-ponto'); pg.wait_for_selector('.etapas', timeout=20000)
            pg.wait_for_function("() => /ESQUERDA/.test(document.querySelector('#status-facial').textContent)", timeout=10000); pg.wait_for_timeout(350)
            larg = pg.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')
            ok('tela do giro cabe em 320 px (sem rolagem lateral)', larg[0] <= larg[1], str(larg))
            pg.screenshot(path='/tmp/ponto_320.png')
            pg.wait_for_selector('#registro-tipo', timeout=15000)
            pg.set_viewport_size({'width': 420, 'height': 900})

            print('\nC) Botão de ver a senha e política de privacidade')
            def abrir_login():
                ctx.clear_cookies(); pg.goto('about:blank'); pg.goto(base_url); pg.wait_for_selector('#formulario-login')
            abrir_login()
            pg.fill('#login-senha', 'MinhaSenha#1')
            ok('a senha começa oculta', pg.get_attribute('#login-senha', 'type') == 'password')
            pg.click('.ver-senha')
            ok('o botão do olho mostra a senha digitada', pg.get_attribute('#login-senha', 'type') == 'text' and pg.input_value('#login-senha') == 'MinhaSenha#1')
            ok('o botão avisa o estado para leitores de tela', pg.get_attribute('.ver-senha', 'aria-pressed') == 'true' and pg.get_attribute('.ver-senha', 'aria-label') == 'Ocultar senha')
            pg.screenshot(path='/tmp/login_senha_visivel.png')
            pg.click('.ver-senha')
            ok('clicando de novo, a senha volta a ficar oculta', pg.get_attribute('#login-senha', 'type') == 'password')
            pg.click('.ver-senha'); pg.keyboard.press('Tab')
            pg.goto(base_url + '#/cadastro'); pg.wait_for_selector('#passo-perfil'); pg.click('[data-perfil=empresa]'); pg.wait_for_selector('#cad-senha')
            ok('o cadastro também tem o botão de ver a senha', pg.locator('#cad-senha ~ .ver-senha').count() == 1)
            pg.goto(base_url + '#/recuperar-senha'); pg.wait_for_selector('#rec-email')
            abrir_login()
            ok('o link da política de privacidade aparece na tela de entrada', pg.locator('a:has-text("Política de Privacidade e Termos de Uso")').is_visible())
            pg.click('a:has-text("Política de Privacidade e Termos de Uso")'); pg.wait_for_selector('.documento')
            doc = pg.inner_text('.documento')
            ok('a política abre sem login, mostra a versão 2 e o nome do responsável (TimeSync)', 'Versão 2' in doc and 'TimeSync' in doc, doc[:300])
            ok('a política explica o giro da cabeça e os rostos guardados', 'vire a cabeça para os lados' in doc and 'no máximo 7' in doc)
            pg.wait_for_timeout(600); pg.screenshot(path='/tmp/politica.png', full_page=False)
            ok('nenhum erro de JavaScript no console', not problemas, '\n'.join(problemas[:5]))
            nav.close()
    finally:
        S.parar()
    print(f'\n{passou} testes passaram, {falhou} falharam.')
    sys.exit(1 if falhou else 0)

if __name__ == '__main__':
    main()
