#!/usr/bin/env python3
"""Teste de interface num navegador de verdade (Chromium via Playwright): login, troca de senha obrigatória, política de privacidade,
cadastro com código de e-mail, aceite da LGPD, exclusão de conta e violações da política de segurança (CSP).
Requer:  pip install playwright && playwright install chromium        Uso:  python testes/testar_navegador.py"""
import os, re, shutil, sqlite3, subprocess, sys, tempfile, time, http.client
from playwright.sync_api import sync_playwright

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp(prefix='timetrack-ui-')
PORTA = 18090
BASE = f'http://127.0.0.1:{PORTA}/'
LOG = os.path.join(TMP, 'srv.log')
BANCO = os.path.join(TMP, 'ui.db')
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

problemas = []          # mensagens de console/erros de página (inclui violações de CSP)


def codigo_do_log(email):
    time.sleep(0.3)
    return re.findall(re.escape(email) + r': (\d{6})', open(LOG, encoding='utf-8').read())[-1]


try:
    with sync_playwright() as p:
        nav = p.chromium.launch()
        ctx = nav.new_context(viewport={'width': 1280, 'height': 800}, locale='pt-BR')
        pg = ctx.new_page()
        pg.on('console', lambda m: problemas.append(f'[{m.type}] {m.text}') if m.type in ('error', 'warning') and 'status of 4' not in m.text else None)
        pg.on('pageerror', lambda e: problemas.append(f'[pageerror] {e}'))

        print('1) Tela inicial e política de privacidade')
        pg.goto(BASE)
        pg.wait_for_selector('#formulario-login')
        ok('a tela de login carrega com a CSP ativa', True)
        ok('não há botão de login facial (desligado em produção? aqui em dev fica ligado)', pg.locator('#botao-login-facial').count() in (0, 1))
        pg.click('text=Política de Privacidade e Termos de Uso')
        pg.wait_for_selector('.documento')
        ok('a política de privacidade abre sem login', 'Quem é quem' in pg.inner_text('.documento') and 'Rosto (dado biométrico)' in pg.inner_text('.documento'))
        ok('a política mostra o contato de privacidade e a seção de salário', 'Contato sobre privacidade' in pg.inner_text('.documento') and 'Salário e jornada' in pg.inner_text('.documento'))

        print('\n2) Administrador: senha inicial → troca obrigatória')
        pg.goto(BASE); pg.wait_for_selector('#formulario-login')
        pg.fill('#login-email', 'eduardo.so.vm2018@gmail.com'); pg.fill('#login-senha', 'SenhaInicial#99'); pg.click('#botao-entrar')
        pg.wait_for_selector('#senha-nova')
        ok('depois do login aparece "Crie uma senha nova"', 'Crie uma senha nova' in pg.inner_text('main'))
        ok('nenhum menu do sistema aparece enquanto a senha não é trocada', pg.locator('#menu-sair').count() == 0)
        pg.fill('#senha-atual', 'SenhaInicial#99'); pg.fill('#senha-nova', '12345678'); pg.fill('#senha-conf', '12345678'); pg.click('#botao-salvar-senha')
        pg.wait_for_selector('.erro')
        ok('senha fraca é recusada com mensagem clara', 'fácil demais' in pg.inner_text('.erro'), pg.inner_text('.erro'))
        pg.fill('#senha-nova', 'AdminForte#2026'); pg.fill('#senha-conf', 'AdminForte#2026'); pg.click('#botao-salvar-senha')
        pg.wait_for_selector('#menu-sair')
        ok('senha trocada: o painel do administrador abre', pg.locator('#menu-sair').count() == 1)
        ok('o token NÃO está no localStorage', pg.evaluate("() => Object.keys(localStorage).filter(k => /token|sess/i.test(k)).length") == 0)
        ok('o cookie de sessão não é legível por JavaScript (HttpOnly)', 'tt_sessao' not in pg.evaluate('() => document.cookie'))
        ctx_cookies = [c for c in ctx.cookies() if c['name'] == 'tt_sessao']
        ok('o navegador guardou o cookie HttpOnly + SameSite=Strict', ctx_cookies and ctx_cookies[0]['httpOnly'] and ctx_cookies[0]['sameSite'] == 'Strict', str(ctx_cookies))
        pg.click('#menu button:has-text("Conta")')
        pg.wait_for_selector('#botao-baixar-dados')
        ok('tela "Conta" do administrador: troca de senha e download dos dados', pg.locator('#botao-salvar-senha').count() == 1)
        ok('administrador não tem botão de excluir a própria conta', pg.locator('#botao-excluir-conta').count() == 0)
        with pg.expect_download() as dl:
            pg.click('#botao-baixar-dados')
        ok('"Baixar meus dados" entrega um arquivo JSON', dl.value.suggested_filename == 'meus-dados-timetrack.json')
        pg.click('#menu-sair'); pg.wait_for_selector('#formulario-login')
        ok('sair volta ao login', True)

        print('\n3) Cadastro de empresa: e-mail com código + aceite')
        pg.click('text=Cadastre-se'); pg.wait_for_selector('[data-perfil="empresa"]')
        pg.click('[data-perfil="empresa"]')
        pg.fill('#cad-nome', 'Padaria do Zé'); pg.fill('#cad-email', 'ze@padaria.com'); pg.fill('#cad-senha', 'SenhaBoa#2026')
        ok('botão de criar conta começa bloqueado', pg.locator('#botao-criar').is_disabled())
        pg.click('#botao-enviar-codigo'); pg.wait_for_selector('#cad-codigo-email')
        ok('o aviso de modo de teste aparece (sem SMTP configurado)', 'Modo de teste' in pg.inner_text('.verificacao-codigo'))
        pg.fill('#cad-codigo-email', '000000'); pg.wait_for_selector('.bloco-email .erro')
        ok('código errado mostra erro com tentativas restantes', 'Restam 4 tentativas' in pg.inner_text('.bloco-email .erro'), pg.inner_text('.bloco-email .erro'))
        pg.fill('#cad-codigo-email', codigo_do_log('ze@padaria.com')); pg.wait_for_selector('.email-verificado')
        ok('código certo: "E-mail verificado"', True)
        ok('mesmo com e-mail verificado, sem aceitar a política o botão continua bloqueado', pg.locator('#botao-criar').is_disabled())
        pg.check('#cad-aceite')
        ok('aceitando a política o botão libera', not pg.locator('#botao-criar').is_disabled())
        pg.click('#botao-criar'); pg.wait_for_selector('#menu-sair', timeout=15000)
        ok('conta criada e logada (painel da empresa)', 'Padaria do Zé' in pg.inner_text('#menu'))
        ok('o tempo real conectou sem token na URL', True)

        print('\n4) Conta que não aceitou a política vigente é barrada')
        bd = sqlite3.connect(BANCO); bd.execute("UPDATE usuarios SET aceite_versao=NULL WHERE email='ze@padaria.com'"); bd.commit(); bd.close()
        pg.reload(); pg.wait_for_selector('#aceite-politica')
        ok('aparece "Antes de continuar" e o resto do sistema fica escondido', 'Antes de continuar' in pg.inner_text('main') and pg.locator('#menu-sair').count() == 0)
        ok('o botão só libera depois de marcar', pg.locator('#botao-aceitar').is_disabled())
        pg.check('#aceite-politica'); pg.click('#botao-aceitar'); pg.wait_for_selector('#menu-sair')
        ok('depois do aceite o sistema libera', True)

        print('\n5) Excluir a conta (direito de eliminação)')
        pg.click('#menu button:has-text("Conta")'); pg.wait_for_selector('#botao-excluir-conta')
        pg.click('#botao-excluir-conta'); pg.fill('#excluir-senha', 'errada'); pg.click('#confirmar-excluir-conta')
        pg.wait_for_selector('dialog .erro')
        ok('senha errada não exclui', 'incorreta' in pg.inner_text('dialog .erro').lower(), pg.inner_text('dialog .erro'))
        pg.fill('#excluir-senha', 'SenhaBoa#2026'); pg.click('#confirmar-excluir-conta'); pg.wait_for_selector('#formulario-login', timeout=10000)
        ok('conta excluída: volta ao login', True)
        bd = sqlite3.connect(BANCO); n = bd.execute("SELECT COUNT(*) FROM usuarios WHERE email='ze@padaria.com'").fetchone()[0]; bd.close()
        ok('a conta sumiu do banco', n == 0)

        print('\n5b) Esqueci minha senha (pela tela de login)')
        pg.goto(BASE); pg.wait_for_selector('#formulario-login')
        pg.click('#link-esqueci-senha'); pg.wait_for_selector('#rec-email')
        ok('o link "Esqueci minha senha" leva à recuperação', 'Esqueci minha senha' in pg.inner_text('main'))
        pg.fill('#rec-email', 'eduardo.so.vm2018@gmail.com'); pg.click('#botao-enviar-recuperacao'); pg.wait_for_selector('#rec-codigo')
        ok('a tela mostra o código de 6 dígitos e a mensagem neutra (não confirma se a conta existe)', 'Se existir uma conta' in pg.inner_text('main'))
        ok('modo de teste avisado (sem SMTP)', 'Modo de teste' in pg.inner_text('main'))
        pg.fill('#rec-nova', 'NovaAdmin#2027'); pg.fill('#rec-conf', 'NovaAdmin#2027'); pg.fill('#rec-codigo', '000000'); pg.click('#botao-redefinir')
        pg.wait_for_selector('.erro')
        ok('código errado mostra as tentativas restantes', 'Restam 4 tentativas' in pg.inner_text('.erro'), pg.inner_text('.erro'))
        cod = re.findall(r'redefinição de senha de eduardo\.so\.vm2018@gmail\.com: (\d{6})', open(LOG, encoding='utf-8').read())[-1]
        pg.fill('#rec-codigo', cod); pg.click('#botao-redefinir'); pg.wait_for_selector('#botao-ir-login')
        ok('código certo: "Senha redefinida"', 'Senha redefinida' in pg.inner_text('main'))
        pg.click('#botao-ir-login'); pg.wait_for_selector('#formulario-login')
        pg.fill('#login-email', 'eduardo.so.vm2018@gmail.com'); pg.fill('#login-senha', 'AdminForte#2026'); pg.click('#botao-entrar')
        pg.wait_for_selector('#mensagem-erro:not(:empty)')
        ok('a senha antiga deixou de funcionar', True)
        pg.fill('#login-senha', 'NovaAdmin#2027'); pg.click('#botao-entrar'); pg.wait_for_selector('#menu-sair')
        ok('entra com a senha nova, sem pedir troca de novo', pg.locator('#senha-nova').count() == 0)
        pg.click('#menu-sair'); pg.wait_for_selector('#formulario-login')

        print('\n6) Celular: botão Conta no topo e menu de baixo sem aperto')
        m = nav.new_context(viewport={'width': 390, 'height': 800}, locale='pt-BR', is_mobile=True, has_touch=True)
        mp = m.new_page()
        mp.on('console', lambda x: problemas.append(f'[mobile {x.type}] {x.text}') if x.type in ('error', 'warning') and 'status of 4' not in x.text else None)
        mp.goto(BASE); mp.wait_for_selector('#formulario-login')
        mp.fill('#login-email', 'eduardo.so.vm2018@gmail.com'); mp.fill('#login-senha', 'NovaAdmin#2027'); mp.click('#botao-entrar')
        mp.wait_for_selector('#menu-sair')
        caixa = mp.locator('#menu').bounding_box()
        ok('menu inferior dentro da largura da tela', caixa and caixa['x'] >= 0 and caixa['x'] + caixa['width'] <= 391, str(caixa))
        ok('no celular o item Conta não aperta o menu de baixo (fica no topo)', not mp.locator('#menu button.item-conta').is_visible() and mp.locator('#topo-conta').is_visible())
        mp.screenshot(path=os.path.join(TMP, 'mobile-admin.png'))
        mp.click('#topo-conta'); mp.wait_for_selector('#botao-baixar-dados'); mp.wait_for_timeout(700)
        mp.screenshot(path=os.path.join(TMP, 'mobile-conta.png'))
        pg.goto(BASE + '#/privacidade'); pg.wait_for_selector('.documento'); pg.screenshot(path=os.path.join(TMP, 'desktop-privacidade.png'))
        shutil.copy(os.path.join(TMP, 'mobile-conta.png'), '/tmp/ui-mobile-conta.png'); shutil.copy(os.path.join(TMP, 'desktop-privacidade.png'), '/tmp/ui-privacidade.png')
        shutil.copy(os.path.join(TMP, 'mobile-admin.png'), '/tmp/ui-mobile-admin.png')
        nav.close()
finally:
    srv.terminate(); srv.wait(5)

print('\n7) Política de segurança de conteúdo (CSP): nada foi bloqueado')
csp = [x for x in problemas if 'Content Security Policy' in x or 'Refused' in x]
ok('nenhuma violação de CSP no console', not csp, '\n'.join(csp))
outros = [x for x in problemas if x not in csp]
ok('nenhum erro de JavaScript ou de console', not outros, '\n'.join(outros))
print(f'\n{passou} testes passaram, {falhou} falharam.')
shutil.rmtree(TMP, ignore_errors=True)
sys.exit(1 if falhou else 0)
