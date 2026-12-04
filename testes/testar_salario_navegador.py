#!/usr/bin/env python3
"""Teste de interface do salário em tempo real (Chromium via Playwright). Usa banco temporário e um RELÓGIO SIMULADO (22/12/2026 às 12:00),
então o resultado não depende do dia em que você roda.   Uso:  python testes/testar_salario_navegador.py"""
import datetime as dt, json, os, random, re, shutil, sqlite3, subprocess, sys, tempfile, time, http.client
from playwright.sync_api import sync_playwright

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp(prefix='timetrack-sal-')
PORTA = 18091
BASE = f'http://127.0.0.1:{PORTA}/'
LOG, BANCO = os.path.join(TMP, 'srv.log'), os.path.join(TMP, 'ui.db')
passou = falhou = 0


def ok(nome, cond, detalhe=''):
    global passou, falhou
    passou += bool(cond); falhou += (not cond)
    print(('  OK     ' if cond else '  FALHOU ') + nome + ('' if cond else f'  {detalhe}'))


env = {**os.environ, 'TIMETRACK_BANCO': BANCO, 'TIMETRACK_PORTA': str(PORTA), 'NAO_ABRIR': '1', 'TIMETRACK_VERIFICAR_EMAIL_CADASTRO': 'sim', 'TIMETRACK_ADMIN_SENHA': 'SenhaInicial#99',
       'TIMETRACK_BACKUP_PASTA': os.path.join(TMP, 'bk'), 'TIMETRACK_BACKUP_HORAS': '0'}
srv = subprocess.Popen([sys.executable, os.path.join(RAIZ, 'servidor.py')], env=env, stdout=open(LOG, 'w'), stderr=subprocess.STDOUT, cwd=RAIZ)
for _ in range(60):
    time.sleep(0.15)
    try:
        c = http.client.HTTPConnection('127.0.0.1', PORTA, timeout=2); c.request('GET', '/api/saude')
        if c.getresponse().status == 200: break
    except OSError:
        pass


def api(metodo, caminho, corpo=None, cookie=None):
    c = http.client.HTTPConnection('127.0.0.1', PORTA, timeout=10)
    h = {'Content-Type': 'application/json', 'X-TimeTrack': '1', 'X-Real-IP': '10.7.7.7'}
    if cookie: h['Cookie'] = cookie
    c.request(metodo, caminho, json.dumps(corpo) if corpo is not None else None, h)
    r = c.getresponse(); dados = json.loads(r.read() or b'{}')
    ck = next((v.split(';')[0] for k, v in r.getheaders() if k.lower() == 'set-cookie'), None)
    return r.status, dados, ck


def cadastrar(tipo, email, nome, codigo=None):
    api('POST', '/api/cadastro/codigo', {'email': email}); time.sleep(0.3)
    cod = re.findall(re.escape(email) + r': (\d{6})', open(LOG, encoding='utf-8').read())[-1]
    prova = api('POST', '/api/cadastro/verificar', {'email': email, 'codigo': cod})[1]['prova']
    corpo = {'tipo': tipo, 'nome': nome, 'email': email, 'senha': 'SenhaBoa#2026', 'prova_email': prova, 'aceite': True}
    if tipo == 'funcionario':
        r = random.Random(email); base = [r.gauss(0, .1) for _ in range(128)]
        corpo.update({'codigo_empresa': codigo, 'aceite_biometrico': True, 'rostos': [[x + r.gauss(0, .01) for x in base] for _ in range(6)]})
    s, d, ck = api('POST', '/api/cadastro', corpo)
    assert s == 200, d
    return ck


def tx(pg, sel):
    return pg.inner_text(sel).replace('\xa0', ' ')


def foto(pg, nome):
    if os.environ.get('TT_FOTOS'):
        pg.screenshot(path=os.path.join(os.environ['TT_FOTOS'], nome + '.png'), full_page=True)


def ms(dia, h, m=0): return int(dt.datetime(2026, 12, dia, h, m).timestamp() * 1000)   # fuso do servidor = fuso do Chromium (mesma máquina)


try:
    ck_emp = cadastrar('empresa', 'empresa@sal.com', 'Padaria Sal')
    codigo = api('GET', '/api/eu', cookie=ck_emp)[1]['empresa']['codigo']
    cadastrar('funcionario', 'joao@sal.com', 'João Silva', codigo)
    bd = sqlite3.connect(BANCO)
    fid = bd.execute("SELECT id FROM usuarios WHERE email='joao@sal.com'").fetchone()[0]
    eid = bd.execute("SELECT id FROM usuarios WHERE email='empresa@sal.com'").fetchone()[0]
    # Registros: 1/12 normal · 2/12 com 2 h extras · 3/12 com 2 h a menos · 4/12 (hoje no relógio simulado) com turno ABERTO desde as 08:00
    bd.execute('UPDATE usuarios SET vinculo_em=? WHERE id=?', (ms(1, 0), fid))
    for dia, ini, fim in ((1, 8, 16), (2, 8, 18), (3, 8, 14)):
        bd.execute("INSERT INTO registros (funcionario_id,empresa_id,tipo,data,local_nome) VALUES (?,?,'entrada',?,'Sede')", (fid, eid, ms(dia, ini)))
        bd.execute("INSERT INTO registros (funcionario_id,empresa_id,tipo,data,local_nome) VALUES (?,?,'saida',?,'Sede')", (fid, eid, ms(dia, fim)))
    bd.execute("INSERT INTO registros (funcionario_id,empresa_id,tipo,data,local_nome) VALUES (?,?,'entrada',?,'Sede')", (fid, eid, ms(4, 8)))
    bd.commit(); bd.close()

    problemas = []
    with sync_playwright() as p:
        nav = p.chromium.launch()

        def entrar(email):
            ctx = nav.new_context(viewport={'width': 1280, 'height': 900}, locale='pt-BR', timezone_id=os.environ.get('TZ') or None)
            pg = ctx.new_page()
            pg.on('console', lambda m: problemas.append(f'[{m.type}] {m.text}') if m.type in ('error', 'warning') and 'status of 4' not in m.text else None)
            pg.on('pageerror', lambda e: problemas.append(f'[pageerror] {e}'))
            pg.clock.install(time=dt.datetime(2026, 12, 22 - 18, 12, 0))      # 4 de dezembro de 2026, 12:00 (sexta)
            pg.goto(BASE); pg.wait_for_selector('#formulario-login')
            pg.fill('#login-email', email); pg.fill('#login-senha', 'SenhaBoa#2026'); pg.click('#botao-entrar'); pg.wait_for_selector('#menu-sair')
            return ctx, pg

        print('1) Empresa define o salário e as regras pela interface')
        ctx, pg = entrar('empresa@sal.com')
        pg.click('#menu button:has-text("Salários")'); pg.wait_for_selector('#cartao-salarios')
        ok('a tela Salários abre pelo menu', 'Salário base dos funcionários' in tx(pg, 'main'))
        ok('o funcionário aparece sem salário definido', 'Sem salário' in tx(pg, '#cartao-salarios'))
        campo = pg.locator('#cartao-salarios input[type=number]').first
        campo.fill('1500')
        ok('salário abaixo do mínimo: o campo fica marcado como inválido e o botão Salvar não deixa enviar',
           campo.get_attribute('aria-invalid') == 'true' and pg.locator('#cartao-salarios button:has-text("Salvar")').first.is_disabled())
        campo.fill('2000'); pg.click('#cartao-salarios button:has-text("Salvar")')
        pg.wait_for_selector('.aviso-toast.ok')
        pg.wait_for_selector('#cartao-salarios :text("Hora normal")')
        ok('salário de R$ 2.000 salvo: aparece a hora normal (R$ 10,00) e a hora extra (R$ 15,00)', 'R$ 10,00' in tx(pg, '#cartao-salarios') and 'R$ 15,00' in tx(pg, '#cartao-salarios'), tx(pg, '#cartao-salarios'))
        pg.click('#extra-valor'); pg.fill('#extra-numero', '20'); pg.click('#salvar-extras'); pg.wait_for_selector('.aviso-toast.ok')
        ok('hora extra em valor fixo (R$ 20) passa a valer no exemplo', 'R$ 20,00' in tx(pg, '#cartao-extras'))
        pg.click('#extra-percentual'); pg.fill('#extra-numero', '30')
        ok('porcentagem abaixo de 50% mostra o aviso legal', 'no mínimo 50%' in tx(pg, '#cartao-extras'))
        pg.fill('#extra-numero', '50'); pg.click('#salvar-extras')
        pg.wait_for_function("() => document.querySelector('#salvar-extras').disabled")
        pg.check('#desconto-ativo'); pg.wait_for_selector('#desc-percentual')
        ok('ligar o desconto mostra porcentagem × valor fixo e a explicação da compensação', 'cobrem as horas faltantes' in tx(pg, '#cartao-descontos'))
        pg.click('#salvar-descontos'); pg.wait_for_selector('.aviso-toast.ok')
        pg.fill('#folga-data', '2026-12-25'); pg.fill('#folga-nome', 'Natal'); pg.click('#folga-adicionar')
        ok('feriado entra na lista', 'Natal' in tx(pg, '#cartao-dias'))
        pg.click('#salvar-dias'); pg.wait_for_selector('.aviso-toast.ok')
        foto(pg, 'empresa-salarios')

        print('\n2) Painel da empresa: folha prevista em tempo real')
        pg.click('#menu button:has-text("Painel")'); pg.wait_for_selector('#estat-folha')
        pg.wait_for_function("() => document.querySelector('#estat-folha b').textContent.includes('2.000')", timeout=15000)
        ok('as horas extras de 2/12 cobriram as faltas de 3/12: nada descontado, nada pago a mais = R$ 2.000,00', 'R$ 2.000,00' in tx(pg, '#estat-folha'), tx(pg, '#estat-folha'))
        foto(pg, 'empresa-painel')
        ok('o cartão do funcionário mostra o salário do mês', 'Salário do mês' in tx(pg, '.cartao-func'))
        ctx.close()

        print('\n3) Funcionário vê o salário em tempo real')
        ctx, pg = entrar('joao@sal.com')
        pg.wait_for_selector('#salario-total')
        ok('o total previsto aparece (R$ 2.000,00 ao meio-dia)', 'R$ 2.000,00' in tx(pg, '#salario-total'), tx(pg, '#salario-total'))
        ok('o salário base aparece', 'R$ 2.000,00' in tx(pg, '#salario-base'))
        ok('aparece o aviso de que 2 h de extras cobriram faltas', 'cobriram horas não trabalhadas' in tx(pg, '#resumo-salario'), tx(pg, '#resumo-salario'))
        ok('nenhum desconto (cobertos pelas extras)', 'R$ 0,00' in tx(pg, '#salario-descontos'))
        pg.clock.fast_forward(6 * 3600 * 1000)                  # passam 6 horas: 18:00, turno aberto desde 08:00 = 10 h → 2 h extras hoje
        pg.wait_for_function("() => document.querySelector('#salario-total').textContent.includes('2.030')", timeout=15000)
        ok('6 h depois o valor SOBE sozinho: 2 h extras de hoje × R$ 15,00 ≈ R$ 2.030,00 (sem recarregar; os segundos reais somam centavos)', bool(re.search(r'R\$ 2\.030,0\d', tx(pg, '#salario-total'))), tx(pg, '#salario-total'))
        ok('as extras pagas aparecem como + R$ 30,0x', bool(re.search(r'\+ R\$ 30,0\d', tx(pg, '#salario-extras'))), tx(pg, '#salario-extras'))
        foto(pg, 'funcionario-inicio')
        ok('o funcionário não vê tela de gestão', pg.locator('#menu button:has-text("Salários")').count() == 0)
        ctx.close()
        nav.close()
    ok('nenhum erro no console nem violação da política de segurança (CSP)', not problemas, '; '.join(problemas)[:400])
except Exception:
    import traceback; traceback.print_exc(); falhou += 1
finally:
    srv.terminate()
    try: srv.wait(5)
    except Exception: pass
    print(f'\n{passou} testes passaram, {falhou} falharam.')
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if falhou else 0)
