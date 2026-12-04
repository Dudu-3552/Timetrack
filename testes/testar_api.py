#!/usr/bin/env python3
"""Testes automáticos do servidor do TimeTrack (só biblioteca padrão). Sobem servidores temporários com bancos temporários:
NÃO mexem no seu timetrack.db.   Uso:  python testes/testar_api.py"""
import http.client, json, math, os, random, re, shutil, sqlite3, subprocess, sys, tempfile, time, hashlib

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp(prefix='timetrack-teste-')
PORTA = 18080
passou = falhou = 0


def ok(nome, cond, detalhe=''):
    global passou, falhou
    if cond:
        passou += 1
        print(f'  OK     {nome}')
    else:
        falhou += 1
        print(f'  FALHOU {nome}  {detalhe}')


class Servidor:
    def __init__(self, nome, banco=None, env=None):
        self.nome, self.banco = nome, banco or os.path.join(TMP, nome + '.db')
        self.log_arq = os.path.join(TMP, nome + '.log')
        self.backups = os.path.join(TMP, nome + '-backups')
        self.env = {**os.environ, 'TIMETRACK_BANCO': self.banco, 'TIMETRACK_PORTA': str(PORTA), 'NAO_ABRIR': '1', 'TIMETRACK_VERIFICAR_EMAIL_CADASTRO': 'sim', 'TIMETRACK_PROXY': '1',
                    'TIMETRACK_BACKUP_PASTA': self.backups, 'TIMETRACK_BACKUP_HORAS': '0', **(env or {})}
        for k in [k for k in self.env if k.startswith('TIMETRACK_') and self.env[k] is None]:
            del self.env[k]
        self.proc = None

    def iniciar(self, esperar=True):
        self.log = open(self.log_arq, 'a')
        self.proc = subprocess.Popen([sys.executable, os.path.join(RAIZ, 'servidor.py')], env=self.env, stdout=self.log, stderr=subprocess.STDOUT, cwd=RAIZ)
        if not esperar:
            return
        for _ in range(100):
            time.sleep(0.1)
            if self.proc.poll() is not None:
                return
            try:
                c = http.client.HTTPConnection('127.0.0.1', PORTA, timeout=2)
                c.request('GET', '/api/saude')
                if c.getresponse().status == 200:
                    return
            except OSError:
                pass

    def parar(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            self.proc.wait(5)
        self.log.close()

    def texto_log(self):
        return open(self.log_arq, encoding='utf-8', errors='replace').read()


class Cli:
    """Navegador de mentira: guarda o cookie de sessão e manda o cabeçalho anti-CSRF."""
    _n = 0

    def __init__(self, host=None):
        Cli._n += 1
        self.ip, self.cookie, self.host = f'10.1.{Cli._n // 250}.{Cli._n % 250 + 1}', None, host
        self.ultimos_cabecalhos = {}

    def req(self, metodo, caminho, corpo=None, csrf=True, extra=None):
        c = http.client.HTTPConnection('127.0.0.1', PORTA, timeout=15)
        h = {'X-Real-IP': self.ip, 'User-Agent': 'testes/1.0'}
        if self.host:
            h['Host'] = self.host
        if self.cookie:
            h['Cookie'] = self.cookie
        if corpo is not None:
            h['Content-Type'] = 'application/json'
        if csrf and metodo != 'GET':
            h['X-TimeTrack'] = '1'
        h.update(extra or {})
        c.request(metodo, caminho, json.dumps(corpo) if corpo is not None else None, h)
        r = c.getresponse()
        bruto = r.read()
        self.ultimos_cabecalhos = {k.lower(): v for k, v in r.getheaders()}
        for k, v in r.getheaders():
            if k.lower() == 'set-cookie':
                par = v.split(';')[0]
                self.cookie = par if par.split('=', 1)[1] else None
                self.set_cookie_bruto = v
        try:
            dados = json.loads(bruto.decode('utf-8'))
        except ValueError:
            dados = bruto
        return r.status, dados

    def get(self, c, **k): return self.req('GET', c, **k)
    def post(self, c, corpo=None, **k): return self.req('POST', c, corpo or {}, **k)
    def put(self, c, corpo=None, **k): return self.req('PUT', c, corpo or {}, **k)
    def delete(self, c, **k): return self.req('DELETE', c, **k)


def consulta(banco, sql, *args):
    """Abre, lê uma linha e FECHA (conexão esquecida aberta atrapalha restaurar backup)."""
    b = sqlite3.connect(banco)
    try:
        return b.execute(sql, args).fetchone()
    finally:
        b.close()


def rosto(semente):
    r = random.Random(semente)
    return [r.gauss(0, 0.1) for _ in range(128)]


def captura(base, k):
    r = random.Random(f'{hash(tuple(base[:3]))}-{k}-{time.time_ns()}')
    return [x + r.gauss(0, 0.01) for x in base]


def a_distancia(base, dist, semente):
    """Rosto 'falso' a uma distância exata (dist) do rosto base, em direção aleatória: simula pessoas mais ou menos parecidas."""
    r = random.Random(semente)
    v = [r.gauss(0, 1) for _ in range(128)]
    n = math.sqrt(sum(x * x for x in v))
    return [b + x / n * dist for b, x in zip(base, v)]


def rumo_a(base, alvo, dist):
    """Ponto na reta de base até alvo, a `dist` de base."""
    total = math.dist(base, alvo)
    return [b + (a - b) * dist / total for b, a in zip(base, alvo)]


def cadastrar(srv, tipo, email, nome, senha='SenhaBoa#2026', codigo_empresa=None, face=None, aceite=True, aceite_bio=True, verificar=True):
    cli = Cli()
    s, _ = cli.post('/api/cadastro/codigo', {'email': email})
    if s != 200:
        return cli, s, _
    cod = re.findall(re.escape(email) + r': (\d{6})', srv.texto_log())[-1]
    s, d = cli.post('/api/cadastro/verificar', {'email': email, 'codigo': cod})
    corpo = {'tipo': tipo, 'nome': nome, 'email': email, 'senha': senha, 'prova_email': d.get('prova') if verificar else 'x', 'aceite': aceite}
    if tipo == 'funcionario':
        corpo.update({'codigo_empresa': codigo_empresa, 'aceite_biometrico': aceite_bio, 'rostos': [captura(face, i) for i in range(6)]})
    s, d = cli.post('/api/cadastro', corpo)
    return cli, s, d


def logar(email, senha, ip=None):
    cli = Cli()
    if ip:
        cli.ip = ip
    s, d = cli.post('/api/login', {'email': email, 'senha': senha})
    return cli, s, d


def main():
    print(f'(arquivos temporários em {TMP})\n')

    # ============================================================ 1) servidor de desenvolvimento, banco novo
    print('1) Administrador inicial: sem senha fixa no código')
    S = Servidor('dev')
    S.iniciar()
    log = S.texto_log()
    m = re.search(r'senha : (\S+)', log)
    ok('não existe senha padrão no código-fonte', 'eduardo123ADMIN' not in open(os.path.join(RAIZ, 'servidor.py'), encoding='utf-8').read())
    ok('o servidor gerou uma senha aleatória e mostrou no terminal', bool(m))
    senha_gerada = m.group(1) if m else ''
    adm, s, d = logar('eduardo.so.vm2018@gmail.com', 'eduardo123ADMIN')
    ok('a senha antiga do código NÃO entra mais', s == 401)
    adm, s, d = logar('eduardo.so.vm2018@gmail.com', senha_gerada)
    ok('login do admin com a senha gerada funciona', s == 200 and 'token' not in d, str(d))
    ck = getattr(adm, 'set_cookie_bruto', '')
    ok('sessão vai em cookie HttpOnly + SameSite=Strict (e não no corpo)', 'HttpOnly' in ck and 'SameSite=Strict' in ck, ck)
    s, d = adm.get('/api/eu')
    ok('/api/eu informa que a senha precisa ser trocada', s == 200 and d['usuario']['trocar_senha'] is True)
    s, d = adm.get('/api/admin/resumo')
    ok('antes de trocar a senha o resto do sistema fica bloqueado (403)', s == 403 and d.get('codigo') == 'TROCAR_SENHA', str(d))
    s, d = adm.post('/api/senha', {'atual': 'errada', 'nova': 'AdminForte#2026'})
    ok('trocar senha exige a senha atual', s == 400)
    s, d = adm.post('/api/senha', {'atual': senha_gerada, 'nova': '12345678'})
    ok('senha fraca é recusada', s == 400, str(d))
    s, d = adm.post('/api/senha', {'atual': senha_gerada, 'nova': 'AdminForte#2026'})
    ok('troca de senha funciona', s == 200, str(d))
    s, d = adm.get('/api/admin/resumo')
    ok('depois de trocar, o admin usa o sistema', s == 200, str(d))

    print('\n2) CSRF, sessão e canal de tempo real')
    s, d = adm.post('/api/logout', csrf=False)
    ok('POST sem o cabeçalho X-TimeTrack é recusado', s == 403)
    s, d = adm.post('/api/logout', extra={'Origin': 'http://site-malicioso.example'})
    ok('POST vindo de outra origem é recusado', s == 403)
    sem = Cli()
    c = http.client.HTTPConnection('127.0.0.1', PORTA, timeout=5)
    c.request('GET', '/api/eventos?t=qualquercoisa')
    ok('tempo real SEM cookie dá 401 (token na URL não vale mais)', c.getresponse().status == 401)
    c = http.client.HTTPConnection('127.0.0.1', PORTA, timeout=5)
    c.request('GET', '/api/eventos', headers={'Cookie': adm.cookie})
    r = c.getresponse()
    ok('tempo real COM cookie conecta', r.status == 200 and b'retry' in r.read(20))
    c.close()

    print('\n3) Arquivos públicos: só o necessário')
    for caminho, esperado in [('/', 200), ('/index.html', 200), ('/app/app.js', 200), ('/css/estilo.css', 200), ('/imagens/logo.svg', 200),
                              ('/servidor.py', 404), ('/timetrack.db', 404), ('/fonte/src/main.jsx', 404), ('/fonte/package.json', 404),
                              ('/app/app.js.map', 404), ('/LEIA-ME.md', 404), ('/backups/', 404), ('/config_email.env', 404), ('/configuracao.env', 404),
                              ('/testes/testar_api.py', 404), ('/implantacao/nginx.conf', 404), ('/imagens/../servidor.py', 404),
                              ('/%2e%2e/servidor.py', 404), ('/imagens/%2e%2e/servidor.py', 404), ('/imagens/%252e%252e/servidor.py', 404), ('/.git/config', 404)]:
        s, d = sem.get(caminho)
        ok(f'GET {caminho} -> {esperado}', s == esperado, f'veio {s}')
    sem.get('/')
    cab = sem.ultimos_cabecalhos
    ok('cabeçalhos de segurança presentes', all(k in cab for k in ('content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy')), str(list(cab)))
    ok('a CSP libera só o próprio site', "default-src 'self'" in cab.get('content-security-policy', '') and "'unsafe-eval'" not in cab.get('content-security-policy', ''))
    s, d = sem.get('/api/publico')
    ok('/api/publico responde sem login', s == 200 and d['politica_versao'] == 3)

    print('\n4) Cadastro: e-mail verificado + aceite da política (LGPD)')
    FA, FB, FC = rosto('ana'), rosto('bruno'), rosto('carlos')
    ea, s, d = cadastrar(S, 'empresa', 'empresa.a@teste.com', 'Empresa A')
    ok('cadastro de empresa A', s == 200, str(d))
    eb, s, d = cadastrar(S, 'empresa', 'empresa.b@teste.com', 'Empresa B')
    ok('cadastro de empresa B', s == 200, str(d))
    _, s, d = cadastrar(S, 'empresa', 'sem.aceite@teste.com', 'Sem Aceite', aceite=False)
    ok('sem aceitar a política o cadastro é recusado', s == 400 and d.get('codigo') == 'ACEITE', str(d))
    _, s, d = cadastrar(S, 'empresa', 'sem.codigo@teste.com', 'Sem Código', verificar=False)
    ok('sem verificar o e-mail o cadastro é recusado', s == 400 and d.get('codigo') == 'EMAIL_NAO_VERIFICADO', str(d))
    codA = ea.get('/api/eu')[1]['empresa']['codigo']
    codB = eb.get('/api/eu')[1]['empresa']['codigo']
    s, d = ea.post('/api/locais', {'nome': 'Sede A', 'endereco': 'Rua A', 'lat': -7.0949, 'lng': -41.4726, 'raio': 150})
    idLA = d['id']
    s, d = eb.post('/api/locais', {'nome': 'Sede B', 'endereco': 'Rua B', 'lat': -23.55, 'lng': -46.63, 'raio': 150})
    idLB = d['id']
    a1, s, d = cadastrar(S, 'funcionario', 'ana@teste.com', 'Ana (A)', codigo_empresa=codA, face=FA)
    ok('funcionária Ana (empresa A)', s == 200, str(d))
    _, s, d = cadastrar(S, 'funcionario', 'semconsent@teste.com', 'Sem Consentimento', codigo_empresa=codA, face=rosto('x'), aceite_bio=False)
    ok('funcionário sem o consentimento de rosto/localização é recusado', s == 400 and d.get('codigo') == 'ACEITE', str(d))
    b1, s, d = cadastrar(S, 'funcionario', 'bruno@teste.com', 'Bruno (B)', codigo_empresa=codB, face=FB)
    ok('funcionário Bruno (empresa B)', s == 200, str(d))
    _, s, d = cadastrar(S, 'funcionario', 'copia@teste.com', 'Mesma Cara', codigo_empresa=codA, face=FA)
    ok('o mesmo rosto não cria uma segunda conta', s == 409, str(d))
    idA1, idB1 = a1.get('/api/eu')[1]['usuario']['id'], b1.get('/api/eu')[1]['usuario']['id']

    print('\n5) Ponto: GPS, rosto e sinais de fraude')
    base = {'lat': -7.0949, 'lng': -41.4726}
    s, d = a1.post('/api/pontos', {**base, 'precisao': 12, 'descritor': captura(FA, 'p1')})
    ok('Ana bate a entrada', s == 200 and d['registro']['tipo'] == 'entrada', str(d))
    dup = captura(FA, 'p2')
    s, d = a1.post('/api/pontos', {'lat': -7.0950, 'lng': -41.4727, 'precisao': 9, 'descritor': dup})
    ok('Ana bate a saída', s == 200 and d['registro']['tipo'] == 'saida', str(d))
    s, d = a1.post('/api/pontos', {'lat': -7.0951, 'lng': -41.4728, 'precisao': 9, 'descritor': dup})
    ok('a MESMA captura do rosto reenviada (replay) é recusada', s == 409 and d.get('codigo') == 'REPETIDA', str(d))
    s, d = a1.post('/api/pontos', {'lat': -23.5, 'lng': -46.6, 'precisao': 9, 'descritor': captura(FA, 'p3')})
    ok('longe do local de trabalho é recusado', s == 403 and d.get('codigo') == 'LOCAL', str(d))
    s, d = a1.post('/api/pontos', {**base, 'precisao': 9, 'descritor': captura(FC, 'p4')})
    ok('rosto de outra pessoa é recusado', s == 403 and d.get('codigo') == 'ROSTO', str(d))
    for i in range(3):
        a1.post('/api/pontos', {'lat': -7.09491234, 'lng': -41.47261234, 'precisao': 0, 'descritor': captura(FA, f'q{i}')})
    s, d = ea.get('/api/registros')
    alertas = ','.join(r['alerta'] for r in d['registros'])
    ok('GPS sem precisão e coordenada idêntica repetida geram alerta', 'GPS_SEM_PRECISAO' in alertas and 'COORD_IGUAL' in alertas, alertas)
    ok('saída logo depois da entrada gera alerta de turno curto', 'TURNO_CURTO' in alertas, alertas)
    bd = sqlite3.connect(S.banco)
    linha = bd.execute('SELECT ip, agente, precisao, dist_rosto, length(assinatura) FROM registros WHERE funcionario_id=? ORDER BY id LIMIT 1', (idA1,)).fetchone()
    ok('o ponto guarda IP, navegador, precisão e distância do rosto (auditoria)', linha and linha[0].startswith('10.1.') and linha[1] == 'testes/1.0' and linha[2] == 12 and linha[3] is not None and linha[4] == 64, str(linha))
    s, d = b1.post('/api/pontos', {'lat': -23.55, 'lng': -46.63, 'precisao': 8, 'descritor': captura(FB, 'b1')})
    ok('Bruno (empresa B) bate o ponto', s == 200, str(d))
    s, d = eb.get('/api/registros')
    idRegB = d['registros'][0]['id']


    print('\n5b) Reconhecimento facial rígido: rosto diferente não passa na mesma conta')
    ec, s, d = cadastrar(S, 'empresa', 'empresa.c@teste.com', 'Empresa C (rosto)')
    ok('empresa C (só para os testes de rosto) criada', s == 200, str(d))
    codC = ec.get('/api/eu')[1]['empresa']['codigo']
    ec.post('/api/locais', {'nome': 'Sede C', 'endereco': 'Rua C', 'lat': -7.0949, 'lng': -41.4726, 'raio': 150})
    FR = rosto('rigido')
    rig, s, d = cadastrar(S, 'funcionario', 'rig@teste.com', 'Rígida (C)', codigo_empresa=codC, face=FR)
    ok('funcionária de teste criada', s == 200, str(d))
    P = {'lat': -7.0949, 'lng': -41.4726, 'precisao': 12}
    s, d = rig.post('/api/pontos', {**P, 'descritor': a_distancia(FR, 0.40, 'r1')})
    ok('mesma pessoa (distância 0,40) é aceita', s == 200, str(d))
    s, d = rig.post('/api/pontos', {**P, 'descritor': a_distancia(FR, 0.56, 'r2')})
    ok('rosto parecido demais para ser seguro (0,56) é recusado (antes passava até 0,58)', s == 403 and d.get('codigo') == 'ROSTO', str(d))
    ok('a resposta de erro não entrega a distância (evita "ajustar" um rosto falso até passar)', 'distancia_rosto' not in d and 'limite' not in d, str(d))
    s, d = rig.post('/api/pontos', {**P, 'descritor': a_distancia(FR, 0.56, 'r3'), 'senha': 'SenhaBoa#2026'})
    ok('rosto diferente + senha CORRETA também é recusado (não existe mais "confirmar com a senha")', s == 403 and d.get('codigo') == 'ROSTO', str(d))
    s, d = rig.post('/api/pontos', {**P, 'descritor': a_distancia(FR, 0.70, 'r4'), 'senha': 'SenhaBoa#2026'})
    ok('rosto bem diferente + senha correta é recusado', s == 403 and d.get('codigo') == 'ROSTO', str(d))
    s, d = rig.post('/api/pontos', {**P, 'descritor': captura(rosto('outra-pessoa'), 'x')})
    ok('rosto totalmente diferente é recusado', s == 403 and d.get('codigo') == 'ROSTO', str(d))
    n0 = len(json.loads(consulta(S.banco, "SELECT rostos FROM usuarios WHERE email='rig@teste.com'")[0]))
    s, d = rig.post('/api/pontos', {**P, 'descritor': a_distancia(FR, 0.46, 'r5')})
    n1 = len(json.loads(consulta(S.banco, "SELECT rostos FROM usuarios WHERE email='rig@teste.com'")[0]))
    ok('aceito por pouco (0,46) NÃO vira modelo guardado: o sistema só aprende rostos muito parecidos', s == 200 and n1 == n0, f'{s} {n0}->{n1}')
    s, d = rig.post('/api/pontos', {**P, 'descritor': a_distancia(FR, 0.25, 'r6')})
    n2 = len(json.loads(consulta(S.banco, "SELECT rostos FROM usuarios WHERE email='rig@teste.com'")[0]))
    ok('rosto muito parecido (0,25) é aceito e aprendido', s == 200 and n2 == n0 + 1, f'{s} {n0}->{n2}')

    FL, FO = rosto('lia'), rosto('leo')
    FO = rumo_a(FL, FO, 0.60)                       # Leo é parecido com a Lia (distância 0,60), mas não o bastante para ser "o mesmo rosto"
    lia, s, d = cadastrar(S, 'funcionario', 'lia@teste.com', 'Lia (C)', codigo_empresa=codC, face=FL)
    leo, s2, d2 = cadastrar(S, 'funcionario', 'leo@teste.com', 'Leo (C)', codigo_empresa=codC, face=FO)
    ok('dois colegas parecidos (distância 0,60) conseguem se cadastrar', s == 200 and s2 == 200, f'{d} {d2}')
    s, d = lia.post('/api/pontos', {**P, 'descritor': rumo_a(FL, FO, 0.40)})
    ok('rosto que está bem mais perto do cadastro do colega (0,20) do que do da conta (0,40) é recusado', s == 403 and d.get('codigo') == 'ROSTO', str(d))
    s, d = lia.post('/api/pontos', {**P, 'descritor': rumo_a(FL, FO, 0.15)})
    ok('o próprio rosto da Lia (perto do dela) passa', s == 200, str(d))

    atu, s, d = cadastrar(S, 'funcionario', 'atu@teste.com', 'Atualiza (C)', codigo_empresa=codC, face=rosto('atualiza'))
    s, d = atu.post('/api/rosto', {'rostos': [captura(rosto('estranho'), i) for i in range(6)]})
    ok('"Atualizar meu rosto" com o rosto de OUTRA pessoa é recusado (não dá para trocar o rosto da conta)', s == 403 and d.get('codigo') == 'ROSTO_DIFERENTE', str(d))
    s, d = atu.post('/api/rosto', {'rostos': [captura(FB, i) for i in range(6)]})
    ok('...e com o rosto de quem já tem outra conta também', s == 409, str(d))
    s, d = atu.post('/api/rosto', {'rostos': [captura(a_distancia(rosto('atualiza'), 0.30, 'u'), i) for i in range(6)]})
    ok('"Atualizar meu rosto" com o próprio rosto (um pouco diferente) funciona', s == 200, str(d))

    # --- óculos: rodada extra de capturas de frente COM óculos (o modelo de rosto erra mais quando os óculos mudam)
    FS = rosto('oculos-sem'); FG = a_distancia(FS, 0.50, 'oculos-com')           # mesma pessoa, 0,50 de distância só por causa dos óculos
    oc, s, d = cadastrar(S, 'funcionario', 'oc@teste.com', 'Óculos (C)', codigo_empresa=codC, face=FS)
    ok('funcionária que usa óculos se cadastra (sem óculos)', s == 200, str(d))
    s, d = oc.post('/api/pontos', {**P, 'descritor': captura(FG, 'a')})
    ok('antes da rodada com óculos: o rosto COM óculos (distância 0,50) é recusado', s == 403 and d.get('codigo') == 'ROSTO', str(d))
    s, d = oc.post('/api/rosto', {'rostos': [captura(FS, i) for i in range(6)] + [captura(FG, 'x'), captura(FG, 'y')]})
    ok('cadastro com a rodada extra (6 sem óculos + 2 com óculos) é aceito', s == 200, str(d))
    ok('as 8 capturas ficam guardadas', len(json.loads(consulta(S.banco, "SELECT rostos FROM usuarios WHERE email='oc@teste.com'")[0])) == 8)
    s, d = oc.post('/api/pontos', {**P, 'descritor': captura(FG, 'b')})
    ok('depois: o rosto COM óculos é reconhecido', s == 200, str(d))
    s, d = oc.post('/api/pontos', {**P, 'descritor': captura(FS, 'c')})
    ok('...e o rosto SEM óculos continua sendo reconhecido', s == 200, str(d))
    s, d = oc.post('/api/pontos', {**P, 'descritor': captura(rosto('outra-pessoa-2'), 'd')})
    ok('...e outra pessoa continua recusada', s == 403 and d.get('codigo') == 'ROSTO', str(d))
    s, d = oc.post('/api/rosto', {'rostos': [captura(FS, i) for i in range(6)] + [captura(rosto('intruso'), 'x'), captura(rosto('intruso'), 'y')]})
    ok('capturas "com óculos" de OUTRA pessoa são recusadas', s == 400, str(d))
    novo2, s, d = cadastrar(S, 'funcionario', 'oc2@teste.com', 'Óculos 2 (C)', codigo_empresa=codC, face=rosto('oculos2-sem'))
    s, d = novo2.post('/api/rosto', {'rostos': [captura(rosto('oculos2-sem'), i) for i in range(6)] + [captura(FG, 'x'), captura(FG, 'y')]})
    ok('capturas com óculos longe demais do rosto cadastrado (0,58+) são recusadas', s == 400, str(d))

    tent, s, d = cadastrar(S, 'funcionario', 'tent@teste.com', 'Tentativas (C)', codigo_empresa=codC, face=rosto('tentativas'))
    codigos = []
    for i in range(12):
        s, d = tent.post('/api/pontos', {**P, 'descritor': a_distancia(rosto('tentativas'), 0.9, f't{i}')})
        codigos.append(s)
    ok('depois de 10 tentativas de rosto em 10 minutos o servidor bloqueia (429)', codigos[:10] == [403] * 10 and codigos[10] == 429, str(codigos))

    print('\n6) Isolamento entre empresas (multiempresa)')
    s, d = ea.get('/api/funcionarios')
    nomes = [f['nome'] for f in d['funcionarios']]
    ok('empresa A vê só os próprios funcionários', nomes == ['Ana (A)'], str(nomes))
    s, d = ea.get(f'/api/funcionarios?empresa_id={eb.get("/api/eu")[1]["usuario"]["id"]}')
    ok('empresa A passando empresa_id da B continua vendo só os seus', [f['nome'] for f in d['funcionarios']] == ['Ana (A)'], str(d)[:200])
    s, _ = ea.put(f'/api/funcionarios/{idB1}', {'carga_min': 300})
    ok('A não altera funcionário da B', s in (403, 404), str(s))
    s, _ = ea.delete(f'/api/funcionarios/{idB1}')
    ok('A não remove funcionário da B', s in (403, 404), str(s))
    ok('Bruno continua na empresa B', [f['nome'] for f in eb.get('/api/funcionarios')[1]['funcionarios']] == ['Bruno (B)'])
    s, _ = ea.put(f'/api/locais/{idLB}', {'nome': 'Invadido', 'endereco': '', 'lat': 0, 'lng': 0, 'raio': 100})
    ok('A não edita local da B', s in (403, 404))
    s, _ = ea.delete(f'/api/locais/{idLB}')
    ok('A não apaga local da B', s in (403, 404))
    ok('local da B intacto', [l['nome'] for l in eb.get('/api/locais')[1]['locais']] == ['Sede B'])
    s, d = ea.get(f'/api/registros?funcionario_id={idB1}')
    ok('A não lê pontos de funcionário da B', s == 200 and d['registros'] == [], str(d)[:200])
    s, _ = ea.post('/api/pontos-manuais', {'funcionario_id': idB1, 'tipo': 'entrada', 'data': int(time.time() * 1000) - 60000})
    ok('A não lança ponto manual para funcionário da B', s in (403, 404), str(s))
    s, _ = ea.put(f'/api/pontos-manuais/{idRegB}', {'tipo': 'saida', 'data': int(time.time() * 1000) - 1000})
    ok('A não edita ponto da B', s in (403, 404))
    s, _ = ea.delete(f'/api/pontos-manuais/{idRegB}')
    ok('A não apaga ponto da B', s in (403, 404))
    ok('ponto da B intacto', any(r['id'] == idRegB for r in eb.get('/api/registros')[1]['registros']))
    ok('funcionário não acessa telas da empresa', a1.get('/api/funcionarios')[0] == 403 and a1.post('/api/locais', {'nome': 'x'})[0] == 403)
    ok('empresa e funcionário não acessam o painel do admin', ea.get('/api/admin/usuarios')[0] == 403 and a1.get('/api/admin/resumo')[0] == 403 and ea.get('/api/admin/resumo')[0] == 403)
    s, d = a1.get(f'/api/registros?funcionario_id={idB1}')
    ok('funcionário só vê os próprios pontos', all(r['funcionario_id'] == idA1 for r in d['registros']))
    s, d = adm.get('/api/admin/usuarios')
    ok('o admin enxerga todas as contas', s == 200 and len(d['usuarios']) >= 5)

    print('\n7) LGPD: direitos do titular, senha provisória e retenção')
    s, d = adm.post('/api/admin/usuarios', {'tipo': 'funcionario', 'nome': 'Criado pelo Admin', 'email': 'novo@teste.com', 'senha': 'Provisoria#123',
                                            'empresa_id': ea.get('/api/eu')[1]['usuario']['id'], 'local_id': idLA})
    ok('admin cria usuário', s == 200, str(d))
    nv, s, d = logar('novo@teste.com', 'Provisoria#123')
    st = nv.get('/api/eu')[1]['usuario']
    ok('conta criada pelo admin exige trocar a senha e aceitar a política', st['trocar_senha'] and st['precisa_aceite'], str(st))
    ok('com pendências o sistema bloqueia (senha)', nv.get('/api/registros')[1].get('codigo') == 'TROCAR_SENHA')
    nv.post('/api/senha', {'atual': 'Provisoria#123', 'nova': 'MinhaSenha#2026'})
    ok('com pendências o sistema bloqueia (aceite)', nv.get('/api/registros')[1].get('codigo') == 'ACEITE_PENDENTE')
    s, _ = nv.post('/api/conta/aceite', {'aceite': True, 'aceite_biometrico': False})
    ok('funcionário precisa dar o consentimento de rosto/localização', s == 400)
    nv.post('/api/conta/aceite', {'aceite': True, 'aceite_biometrico': True})
    ok('depois de resolver as pendências, tudo libera', nv.get('/api/registros')[0] == 200)
    s, d = a1.get('/api/conta/dados')
    bruto = json.dumps(d)
    ok('exportação dos dados do titular inclui os pontos', s == 200 and len(d['registros_de_ponto']) >= 2 and d['rosto']['cadastrado'], bruto[:200])
    ok('a exportação não vaza hash de senha nem vetores do rosto', 'senha_hash' not in bruto and 'senha_sal' not in bruto and '"rostos"' not in bruto)
    nv2, s, d = cadastrar(S, 'funcionario', 'carlos@teste.com', 'Carlos (A)', codigo_empresa=codA, face=FC)
    idC = nv2.get('/api/eu')[1]['usuario']['id']
    s, _ = nv2.delete('/api/conta/rosto')
    ok('titular apaga o próprio rosto', s == 200 and nv2.get('/api/eu')[1]['usuario']['tem_rosto'] is False)
    s, d = nv2.post('/api/pontos', {**base, 'precisao': 9, 'descritor': captura(FC, 'z')})
    ok('sem rosto cadastrado não bate ponto', s == 400)
    s, _ = a1.post('/api/conta/excluir', {'senha': 'errada'})
    ok('excluir a conta exige a senha', s == 400)
    s, _ = a1.post('/api/conta/excluir', {'senha': 'SenhaBoa#2026'})
    ok('titular exclui a própria conta', s == 200, str(s))
    ok('login da conta excluída não funciona mais', logar('ana@teste.com', 'SenhaBoa#2026')[1] == 401)
    ok('a conta excluída some da equipe', 'Ana (A)' not in [f['nome'] for f in ea.get('/api/funcionarios')[1]['funcionarios']])
    nomes_reg = {r['funcionario_nome'] for r in ea.get('/api/registros')[1]['registros']}
    ok('os pontos ficam com a empresa, sem identificar a pessoa', nomes_reg and all(n.startswith('Ex-funcionário') for n in nomes_reg), str(nomes_reg))
    linha = bd.execute('SELECT email, rostos, ativo FROM usuarios WHERE id=?', (idA1,)).fetchone()
    ok('no banco: e-mail anonimizado e rosto apagado', linha[0].startswith('removido-') and linha[1] is None and linha[2] == 0, str(linha))
    s, d = ea.post('/api/conta/excluir', {'senha': 'SenhaBoa#2026'})
    ok('empresa com funcionários não pode se excluir', s == 409, str(d))
    bd.execute('UPDATE registros SET data=? WHERE funcionario_id=?', (int((time.time() - 6 * 365 * 86400) * 1000), idA1))
    bd.commit()


    print('\n7b) Salário, horas extras e descontos')
    idEmpA = ea.get('/api/eu')[1]['usuario']['id']
    emp = ea.get('/api/eu')[1]['empresa']
    ok('empresa nova começa com as regras padrão (hora extra +50%, desconto desligado, seg–sex)',
       emp['pagamento']['extra_modo'] == 'percentual' and emp['pagamento']['extra_valor'] == 50 and emp['pagamento']['desc_ativo'] is False
       and emp['pagamento']['dias_semana'] == [1, 2, 3, 4, 5] and emp['pagamento']['folgas'] == [], str(emp))
    ok('o salário mínimo vem do servidor (R$ 1.621,00)', emp['salario_minimo'] == 1621.0)
    eu_nv = nv.get('/api/eu')[1]
    ok('funcionário vê as regras da empresa e o próprio salário (ainda não definido)', eu_nv['empresa']['pagamento']['extra_valor'] == 50 and eu_nv['usuario']['salario_base'] is None, str(eu_nv)[:300])
    ok('quem entrou na empresa tem a data de entrada registrada', eu_nv['usuario']['vinculo_em'] is not None)

    s, d = ea.put(f'/api/funcionarios/{idC}', {'salario_base': 1500})
    ok('salário abaixo do mínimo é recusado, com o valor do mínimo na mensagem', s == 400 and '1.621,00' in d.get('erro', ''), str(d))
    s, d = ea.put(f'/api/funcionarios/{idC}', {'salario_base': 'abc'})
    ok('salário que não é número é recusado', s == 400, str(d))
    s, d = ea.put(f'/api/funcionarios/{idC}', {'salario_base': -3000})
    ok('salário negativo é recusado', s == 400, str(d))
    s, d = ea.put(f'/api/funcionarios/{idC}', {'salario_base': 99999999})
    ok('salário absurdo (erro de digitação) é recusado', s == 400, str(d))
    s, d = ea.put(f'/api/funcionarios/{idC}', {'salario_base': 1621})
    ok('o salário mínimo exato é aceito', s == 200, str(d))
    ok('...e aparece para a empresa', {f['id']: f['salario_base'] for f in ea.get('/api/funcionarios')[1]['funcionarios']}[idC] == 1621.0)
    s, d = ea.put(f'/api/funcionarios/{idC}', {'salario_base': '2.500,50'})
    ok('formato brasileiro (2.500,50) é aceito', s == 200 and {f['id']: f['salario_base'] for f in ea.get('/api/funcionarios')[1]['funcionarios']}[idC] == 2500.5, str(d))
    ok('o banco guarda em centavos (sem erro de arredondamento)', consulta(S.banco, 'SELECT salario_centavos FROM usuarios WHERE id=?', idC)[0] == 250050)
    ok('o funcionário vê o próprio salário', nv2.get('/api/eu')[1]['usuario']['salario_base'] == 2500.5)
    ok('o outro funcionário da mesma empresa NÃO vê esse salário', nv.get('/api/eu')[1]['usuario']['salario_base'] is None)
    ok('funcionário não altera salário (nem o próprio)', nv2.put(f'/api/funcionarios/{idC}', {'salario_base': 9000})[0] == 403)
    ok('funcionário não lista a equipe (onde estão os salários)', nv2.get('/api/funcionarios')[0] == 403)
    s, _ = eb.put(f'/api/funcionarios/{idC}', {'salario_base': 3000})
    ok('outra empresa não define salário do funcionário alheio', s in (403, 404), str(s))
    s, d = ea.put(f'/api/funcionarios/{idC}', {'salario_base': None})
    ok('salário pode ser limpo (volta a "não definido")', s == 200 and {f['id']: f['salario_base'] for f in ea.get('/api/funcionarios')[1]['funcionarios']}[idC] is None)
    ea.put(f'/api/funcionarios/{idC}', {'salario_base': 2500.5})

    s, d = ea.put('/api/empresa/pagamento', {'extra_modo': 'valor', 'extra_valor': 20})
    ok('empresa define hora extra em valor fixo (R$ 20,00/h)', s == 200 and d['politica']['extra_modo'] == 'valor' and d['politica']['extra_valor'] == 20, str(d))
    ok('...e o funcionário recebe a regra na hora', nv2.get('/api/eu')[1]['empresa']['pagamento']['extra_valor'] == 20)
    s, d = ea.put('/api/empresa/pagamento', {'extra_modo': 'percentual', 'extra_valor': 75})
    ok('empresa define hora extra em porcentagem (75%)', s == 200 and d['politica']['extra_valor'] == 75)
    ok('modo inválido é recusado', ea.put('/api/empresa/pagamento', {'extra_modo': 'xyz', 'extra_valor': 10})[0] == 400)
    ok('valor negativo é recusado', ea.put('/api/empresa/pagamento', {'extra_modo': 'valor', 'extra_valor': -1})[0] == 400)
    ok('porcentagem acima de 300% é recusada', ea.put('/api/empresa/pagamento', {'extra_modo': 'percentual', 'extra_valor': 301})[0] == 400)
    ok('valor fixo acima de R$ 1.000/h é recusado', ea.put('/api/empresa/pagamento', {'extra_modo': 'valor', 'extra_valor': 1001})[0] == 400)
    ok('texto no lugar do número é recusado', ea.put('/api/empresa/pagamento', {'extra_valor': 'muito'})[0] == 400)
    ok('as regras recusadas não alteraram o que estava salvo', ea.get('/api/eu')[1]['empresa']['pagamento']['extra_valor'] == 75)

    antes = int(time.time() * 1000)
    s, d = ea.put('/api/empresa/pagamento', {'desc_ativo': True, 'desc_modo': 'percentual', 'desc_valor': 100})
    p = d['politica']
    ok('empresa liga o desconto por hora não trabalhada (100% da hora)', s == 200 and p['desc_ativo'] is True and p['desc_valor'] == 100, str(d))
    ok('ao ligar, o desconto só vale dali em diante (o passado não é cobrado)', p['desc_desde'] is not None and p['desc_desde'] >= antes - 1000, str(p))
    desde1 = p['desc_desde']
    s, d = ea.put('/api/empresa/pagamento', {'desc_modo': 'valor', 'desc_valor': 12.5})
    ok('desconto em valor fixo (R$ 12,50 por hora)', s == 200 and d['politica']['desc_modo'] == 'valor' and d['politica']['desc_valor'] == 12.5)
    ok('mexer no valor não reinicia a data de início do desconto', d['politica']['desc_desde'] == desde1)
    ok('desconto em porcentagem acima de 100% é recusado', ea.put('/api/empresa/pagamento', {'desc_modo': 'percentual', 'desc_valor': 150})[0] == 400)
    ok('opção de desconto que não é sim/não é recusada', ea.put('/api/empresa/pagamento', {'desc_ativo': 'talvez'})[0] == 400)
    s, d = ea.put('/api/empresa/pagamento', {'desc_ativo': False})
    ok('desligar o desconto limpa a data de início', s == 200 and d['politica']['desc_ativo'] is False and d['politica']['desc_desde'] is None)
    time.sleep(0.01)
    s, d = ea.put('/api/empresa/pagamento', {'desc_ativo': True})
    ok('ligar de novo começa de novo a partir de agora (o período desligado não é cobrado)', d['politica']['desc_desde'] > desde1)
    ok('a regra enviada só em parte preserva o resto', d['politica']['extra_modo'] == 'percentual' and d['politica']['extra_valor'] == 75 and d['politica']['desc_valor'] == 12.5)

    s, d = ea.put('/api/empresa/pagamento', {'dias_semana': [1, 2, 3, 4, 5, 6]})
    ok('dias de trabalho: seg a sáb', s == 200 and d['politica']['dias_semana'] == [1, 2, 3, 4, 5, 6])
    ok('nenhum dia de trabalho é recusado', ea.put('/api/empresa/pagamento', {'dias_semana': []})[0] == 400)
    ok('dia da semana inexistente é recusado', ea.put('/api/empresa/pagamento', {'dias_semana': [1, 7]})[0] == 400)
    s, d = ea.put('/api/empresa/pagamento', {'dias_semana': [5, 1, 1, 3]})
    ok('dias repetidos ou fora de ordem são arrumados', d['politica']['dias_semana'] == [1, 3, 5], str(d))
    s, d = ea.put('/api/empresa/pagamento', {'folgas': [{'data': '2026-12-25', 'nome': 'Natal'}, {'data': '2026-12-08', 'nome': 'Feriado local'}, {'data': '2026-12-25', 'nome': 'repetida'}]})
    ok('folgas: salvas em ordem de data e sem repetir o mesmo dia', s == 200 and [f['data'] for f in d['politica']['folgas']] == ['2026-12-08', '2026-12-25'], str(d))
    ok('data de folga inválida é recusada', ea.put('/api/empresa/pagamento', {'folgas': [{'data': '2026-13-45', 'nome': 'x'}]})[0] == 400)
    ok('data de folga em formato errado é recusada', ea.put('/api/empresa/pagamento', {'folgas': [{'data': '25/12/2026', 'nome': 'x'}]})[0] == 400)
    ok('lista de folgas que não é lista é recusada', ea.put('/api/empresa/pagamento', {'folgas': 'natal'})[0] == 400)
    ok('folgas demais são recusadas', ea.put('/api/empresa/pagamento', {'folgas': [{'data': f'2027-01-{i % 28 + 1:02d}', 'nome': str(i)} for i in range(130)]})[0] == 400)
    ok('o funcionário recebe os dias e as folgas da empresa', [f['data'] for f in nv2.get('/api/eu')[1]['empresa']['pagamento']['folgas']] == ['2026-12-08', '2026-12-25'])

    ok('funcionário não muda as regras de pagamento', nv2.put('/api/empresa/pagamento', {'extra_valor': 500})[0] == 403)
    ok('sem login não muda as regras de pagamento', Cli().put('/api/empresa/pagamento', {'extra_valor': 500})[0] == 401)
    ok('as regras da empresa A não vazam para a empresa B', eb.get('/api/eu')[1]['empresa']['pagamento']['extra_valor'] == 50 and eb.get('/api/eu')[1]['empresa']['pagamento']['desc_ativo'] is False)
    s, d = eb.put('/api/empresa/pagamento', {'extra_modo': 'percentual', 'extra_valor': 100, 'empresa_id': idEmpA})
    ok('empresa B não consegue mexer nas regras da A passando empresa_id', ea.get('/api/eu')[1]['empresa']['pagamento']['extra_valor'] == 75 and eb.get('/api/eu')[1]['empresa']['pagamento']['extra_valor'] == 100, str(d))
    eb.put('/api/empresa/pagamento', {'extra_valor': 50})

    s, d = adm.put(f'/api/empresa/pagamento?empresa_id={idEmpA}', {'extra_valor': 60})
    ok('administrador altera as regras de qualquer empresa', s == 200 and ea.get('/api/eu')[1]['empresa']['pagamento']['extra_valor'] == 60, str(d))
    s, d = adm.put('/api/empresa/pagamento', {'extra_valor': 60})
    ok('administrador precisa escolher a empresa', s == 400)
    s, d = adm.post('/api/admin/usuarios', {'tipo': 'funcionario', 'nome': 'Com Salário', 'email': 'comsalario@teste.com', 'senha': 'Provisoria#123', 'empresa_id': idEmpA, 'salario_base': 3000})
    ok('administrador cria funcionário já com salário', s == 200, str(d))
    ok('...e a data de entrada fica registrada', consulta(S.banco, "SELECT salario_centavos, vinculo_em FROM usuarios WHERE email='comsalario@teste.com'")[0] == 300000 and consulta(S.banco, "SELECT vinculo_em FROM usuarios WHERE email='comsalario@teste.com'")[0] is not None)
    s, d = adm.post('/api/admin/usuarios', {'tipo': 'funcionario', 'nome': 'Salário Baixo', 'email': 'baixo@teste.com', 'senha': 'Provisoria#123', 'empresa_id': idEmpA, 'salario_base': 1000})
    ok('administrador também não passa do salário mínimo', s == 400 and '1.621,00' in d.get('erro', ''), str(d))
    idCS = consulta(S.banco, "SELECT id FROM usuarios WHERE email='comsalario@teste.com'")[0]
    s, d = adm.put(f'/api/admin/usuarios/{idCS}', {'salario_base': 4200.75})
    ok('administrador edita o salário de um funcionário', s == 200 and consulta(S.banco, 'SELECT salario_centavos FROM usuarios WHERE id=?', idCS)[0] == 420075, str(d))
    s, d = adm.put(f'/api/admin/usuarios/{idCS}', {'nome': 'Com Salário'})
    ok('editar outro campo não apaga o salário', consulta(S.banco, 'SELECT salario_centavos FROM usuarios WHERE id=?', idCS)[0] == 420075)
    ok('o administrador enxerga os salários na lista de usuários', any(u.get('salario_base') == 4200.75 for u in adm.get('/api/admin/usuarios')[1]['usuarios']))

    s, d = nv2.get('/api/conta/dados')
    ok('a exportação LGPD inclui o salário do titular', s == 200 and d.get('salario_base') == 2500.5, str(d)[:200])
    s, d = ea.get('/api/conta/dados')
    ok('a exportação da empresa inclui as regras de pagamento', s == 200 and d['regras_de_pagamento']['extra_valor'] == 60, str(d)[:200])
    ok('o pedido de registros aceita o mês inteiro da equipe (limite de 20 mil)', ea.get('/api/registros?limite=20000')[0] == 200)

    s, _ = ea.delete(f'/api/funcionarios/{idC}')
    ok('funcionário removido da empresa perde o salário e a data de entrada (outra empresa não herda)',
       s == 200 and consulta(S.banco, 'SELECT salario_centavos, vinculo_em FROM usuarios WHERE id=?', idC) == (None, None))
    s, _ = nv2.post('/api/vincular', {'codigo': codB})
    ok('ao entrar em outra empresa a data de entrada é nova e o salário começa vazio', s == 200 and nv2.get('/api/eu')[1]['usuario']['salario_base'] is None and nv2.get('/api/eu')[1]['usuario']['vinculo_em'] is not None)

    print('\n8) Limite de tentativas sobrevive a reinício do servidor')
    ip = '10.9.9.9'
    codigos = [logar('alvo@teste.com', 'errada', ip)[1] for _ in range(9)]
    ok('depois de 8 tentativas erradas vem 429', codigos[-1] == 429, str(codigos))
    S.parar()
    S.iniciar()
    ok('após reiniciar o servidor o bloqueio continua', logar('alvo@teste.com', 'errada', ip)[1] == 429)
    time.sleep(1.5)                                       # a rotina de manutenção roda ao iniciar
    bd2 = sqlite3.connect(S.banco)
    ok('retenção: pontos com mais de 5 anos foram apagados', bd2.execute('SELECT COUNT(*) FROM registros WHERE funcionario_id=?', (idA1,)).fetchone()[0] == 0)
    ok('retenção: conta anonimizada sem pontos é removida de vez', bd2.execute('SELECT COUNT(*) FROM usuarios WHERE id=?', (idA1,)).fetchone()[0] == 0)
    ok('retenção: pontos recentes de outras pessoas ficam', bd2.execute('SELECT COUNT(*) FROM registros').fetchone()[0] >= 1)
    bd2.close()
    S.parar()

    # ============================================================ migração a partir do banco entregue (v5) + hash antigo
    print('\n9) Atualização de um banco antigo (v5): nada se perde')
    antigo = os.path.join(TMP, 'migra.db')
    shutil.copy(os.path.join(RAIZ, 'timetrack.db'), antigo)
    b = sqlite3.connect(antigo)
    if b.execute('PRAGMA user_version').fetchone()[0] >= 7:      # o timetrack.db da pasta já foi atualizado pelo servidor: marca como versão 5 para o servidor refazer a migração
        b.execute('PRAGMA user_version=5'); b.commit()
    antes = {t: b.execute(f'SELECT COUNT(*) FROM {t}').fetchone()[0] for t in ('usuarios', 'registros', 'locais')}
    sal = 'ab' * 16
    h200 = hashlib.pbkdf2_hmac('sha256', b'SenhaAntiga#1', bytes.fromhex(sal), 200_000).hex()
    b.execute("INSERT INTO usuarios (tipo,nome,email,senha_hash,senha_sal,criado_em) VALUES ('empresa','Empresa Antiga','antiga@teste.com',?,?,1)", (h200, sal))
    b.commit(); b.close()
    antes['usuarios'] += 1
    M = Servidor('migra', banco=antigo)
    M.iniciar()
    lm = M.texto_log()
    ok('migração para a versão 8 anunciada', 'versão 8' in lm, lm[-300:])
    ok('backup automático feito ANTES de migrar', any('antes-v8' in f for f in os.listdir(M.backups)) if os.path.isdir(M.backups) else False)
    b = sqlite3.connect(antigo)
    depois = {t: b.execute(f'SELECT COUNT(*) FROM {t}').fetchone()[0] for t in ('usuarios', 'registros', 'locais')}
    ok('contas, pontos e locais preservados', antes == depois, f'{antes} -> {depois}')
    ok('colunas de salário criadas no banco antigo (salário vazio, regras vazias)', b.execute("SELECT COUNT(*) FROM usuarios WHERE salario_centavos IS NOT NULL OR pagamento IS NOT NULL").fetchone()[0] == 0)
    ok('funcionários antigos ganham a data de entrada na empresa', b.execute("SELECT COUNT(*) FROM usuarios WHERE tipo='funcionario' AND empresa_id IS NOT NULL AND vinculo_em IS NULL").fetchone()[0] == 0)
    ok('administradores antigos precisam trocar a senha', b.execute("SELECT MIN(trocar_senha) FROM usuarios WHERE tipo='admin'").fetchone()[0] == 1)
    ok('nenhum admin novo foi criado por cima (sem backdoor de senha padrão)', b.execute("SELECT COUNT(*) FROM usuarios WHERE tipo='admin'").fetchone()[0] == 1 and 'CONTA DE ADMINISTRADOR CRIADA' not in lm)
    b.close()
    cli, s, d = logar('antiga@teste.com', 'SenhaAntiga#1')
    ok('quem tinha senha com hash antigo continua entrando', s == 200)
    ok('...e o hash é atualizado para o forte', consulta(antigo, "SELECT senha_iter FROM usuarios WHERE email='antiga@teste.com'")[0] == 600000)
    ok('pontos antigos (sem auditoria) continuam legíveis', cli.get('/api/eu')[0] == 200)
    M.parar()

    print('\n10) Banco antigo sem versão não é apagado')
    sem_versao = os.path.join(TMP, 'semversao.db')
    b = sqlite3.connect(sem_versao); b.execute('CREATE TABLE coisa (x)'); b.execute('INSERT INTO coisa VALUES (42)'); b.commit(); b.close()
    V = Servidor('semversao', banco=sem_versao)
    V.iniciar()
    guardados = [f for f in os.listdir(TMP) if f.startswith('semversao.db.antigo-')]
    ok('o arquivo antigo foi guardado (.bak), não apagado', len(guardados) == 1 and consulta(os.path.join(TMP, guardados[0]), 'SELECT x FROM coisa')[0] == 42)
    V.parar()

    print('\n11) Backup e restauração')
    bd.close()
    R = Servidor('dev', banco=S.banco)
    saida = subprocess.run([sys.executable, os.path.join(RAIZ, 'servidor.py'), '--backup'], env=R.env, capture_output=True, text=True, cwd=RAIZ)
    caminho = re.search(r'Backup criado: (.+)', saida.stdout)
    ok('python servidor.py --backup cria um backup íntegro', bool(caminho) and os.path.exists(caminho.group(1).strip()), saida.stdout + saida.stderr)
    arq = caminho.group(1).strip()
    if os.name != 'nt':
        ok('o backup só é legível pelo dono (0600)', oct(os.stat(arq).st_mode & 0o777) == '0o600', oct(os.stat(arq).st_mode & 0o777))
    n0 = consulta(S.banco, 'SELECT COUNT(*) FROM usuarios')[0]
    b = sqlite3.connect(S.banco); b.execute("DELETE FROM usuarios WHERE email='empresa.b@teste.com'"); b.commit(); b.close()
    saida = subprocess.run([sys.executable, os.path.join(RAIZ, 'servidor.py'), '--restaurar', arq], env=R.env, capture_output=True, text=True, cwd=RAIZ)
    n1 = consulta(S.banco, 'SELECT COUNT(*) FROM usuarios')[0]
    ok('--restaurar traz de volta o que foi apagado', n1 == n0, saida.stdout + saida.stderr)
    ok('antes de restaurar, o banco atual também é guardado', 'antes-restaurar' in saida.stdout)
    corrompido = os.path.join(TMP, 'lixo.db'); open(corrompido, 'wb').write(b'isto nao e um banco sqlite' * 50)
    saida = subprocess.run([sys.executable, os.path.join(RAIZ, 'servidor.py'), '--restaurar', corrompido], env=R.env, capture_output=True, text=True, cwd=RAIZ)
    ok('arquivo corrompido é recusado sem tocar no banco', saida.returncode != 0 and consulta(S.banco, 'SELECT COUNT(*) FROM usuarios')[0] == n0)

    # ============================================================ produção
    print('\n12) Modo produção (atrás de HTTPS)')
    P = Servidor('prod', env={'TIMETRACK_PRODUCAO': '1', 'TIMETRACK_DOMINIOS': 'ponto.exemplo.com', 'TIMETRACK_ADMIN_SENHA': 'SenhaInicial#99'})
    P.iniciar()
    c = Cli(host='ponto.exemplo.com')
    s, _ = c.get('/')
    ok('domínio configurado é atendido', s == 200)
    ok('HSTS enviado', 'strict-transport-security' in c.ultimos_cabecalhos)
    s, _ = Cli(host='site-falso.com').get('/')
    ok('outro Host é recusado', s == 400)
    ad = Cli(host='ponto.exemplo.com')
    s, d = ad.post('/api/login', {'email': 'eduardo.so.vm2018@gmail.com', 'senha': 'SenhaInicial#99'})
    ok('admin entra com a senha definida em TIMETRACK_ADMIN_SENHA', s == 200, str(d))
    ok('o cookie de sessão é Secure', 'Secure' in ad.set_cookie_bruto, ad.set_cookie_bruto)
    ok('entrar só com o rosto vem DESLIGADO em produção', ad.post('/api/login-facial', {'descritor': rosto('q')})[0] == 403)
    ad.post('/api/senha', {'atual': 'SenhaInicial#99', 'nova': 'OutraSenha#2026'})
    s, d = ad.post('/api/admin/zerar', {'confirmacao': 'APAGAR', 'o_que': 'registros'})
    ok('apagar dados em massa fica bloqueado em produção', s == 403, str(d))
    P.parar()
    fraco = Servidor('prod2', env={'TIMETRACK_ADMIN_SENHA': '123'})
    fraco.iniciar(esperar=False); time.sleep(2)
    ok('senha de admin fraca no ambiente: o servidor se recusa a iniciar', fraco.proc.poll() not in (None, 0), fraco.texto_log()[-200:])
    fraco.parar()

    print('\n13) Arquivo de configuração (configuracao.env)')
    import importlib.util
    spec = importlib.util.spec_from_file_location('servidor_teste', os.path.join(RAIZ, 'servidor.py'))
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    arq = os.path.join(TMP, 'cfg.env')
    open(arq, 'w', encoding='utf-8').write('# comentário\nPRODUCAO=1\nOPERADOR_NOME="Padaria do Zé Ltda"\n  smtp_servidor = smtp.exemplo.com  \nSEM_IGUAL\nRETENCAO_ANOS=3\n')
    mod.ARQUIVOS_CONFIG = [arq]
    cf = mod.configuracao()
    ok('lê CHAVE=valor, ignora comentários, remove aspas e espaços', cf.get('PRODUCAO') == '1' and cf.get('OPERADOR_NOME') == 'Padaria do Zé Ltda' and cf.get('SMTP_SERVIDOR') == 'smtp.exemplo.com', str(cf))
    os.environ['TIMETRACK_RETENCAO_ANOS'] = '9'
    ok('variável de ambiente TIMETRACK_* tem prioridade sobre o arquivo', mod.cfg_int('RETENCAO_ANOS', 5) == 9)
    del os.environ['TIMETRACK_RETENCAO_ANOS']
    ok('valor inválido volta ao padrão', (mod.cfg_int('OPERADOR_NOME', 7)) == 7)

    print('\n14) Esqueci minha senha (código de 6 dígitos por e-mail)')
    Rs = Servidor('reset')
    Rs.iniciar()

    def codigo_da_senha(email):
        for _ in range(30):
            achados = re.findall(r'redefinição de senha de ' + re.escape(email) + r': (\d{6})', Rs.texto_log())
            if achados:
                return achados[-1]
            time.sleep(0.1)
        return None
    emp, s, d = cadastrar(Rs, 'empresa', 'reset@teste.com', 'Empresa Reset', senha='SenhaAntiga#2026')
    ok('conta de teste criada', s == 200, str(d))
    outro = Cli()
    s1, d1 = outro.post('/api/senha/codigo', {'email': 'reset@teste.com'})
    s2, d2 = outro.post('/api/senha/codigo', {'email': 'ninguem@teste.com'})
    ok('a resposta é idêntica para e-mail cadastrado e não cadastrado (não revela quem tem conta)', s1 == s2 == 200 and d1 == d2, f'{d1} / {d2}')
    cod = codigo_da_senha('reset@teste.com')
    time.sleep(0.3)
    ok('o código é gerado só para a conta que existe', cod is not None and 'ninguem@teste.com' not in Rs.texto_log())
    s3, d3 = outro.post('/api/senha/codigo', {'email': 'reset@teste.com'})
    ok('pedir de novo logo em seguida não acusa nada (sem vazar a existência da conta)', s3 == 200 and d3 == d1, f'{s3} {d3}')
    s, d = outro.post('/api/senha/redefinir', {'email': 'reset@teste.com', 'codigo': cod, 'nova': '12345678'})
    ok('senha fraca é recusada sem gastar o código', s == 400 and 'fácil demais' in d.get('erro', ''), str(d))
    s, d = outro.post('/api/senha/redefinir', {'email': 'reset@teste.com', 'codigo': '000000', 'nova': 'NovaSenha#2026'})
    ok('código errado informa as tentativas restantes', s == 400 and d.get('codigo') == 'INCORRETO' and d.get('restam') == 4, str(d))
    s, d = outro.post('/api/senha/redefinir', {'email': 'ninguem@teste.com', 'codigo': '123456', 'nova': 'NovaSenha#2026'})
    ok('e-mail inexistente recebe a resposta genérica', s == 400 and d.get('codigo') == 'CODIGO_INVALIDO', str(d))
    ok('antes de redefinir, a senha antiga ainda vale e a sessão antiga está de pé', logar('reset@teste.com', 'SenhaAntiga#2026')[1] == 200 and emp.get('/api/eu')[0] == 200)
    s, d = outro.post('/api/senha/redefinir', {'email': 'reset@teste.com', 'codigo': cod, 'nova': 'NovaSenha#2026'})
    ok('código certo + senha nova: senha redefinida', s == 200, str(d))
    ok('a sessão que estava aberta foi derrubada', emp.get('/api/eu')[0] == 401)
    ok('a senha antiga não entra mais', logar('reset@teste.com', 'SenhaAntiga#2026')[1] == 401)
    ok('a senha nova entra', logar('reset@teste.com', 'NovaSenha#2026')[1] == 200)
    s, d = outro.post('/api/senha/redefinir', {'email': 'reset@teste.com', 'codigo': cod, 'nova': 'OutraSenha#2026'})
    ok('o código só vale uma vez', s == 400 and d.get('codigo') == 'CODIGO_INVALIDO', str(d))
    time.sleep(0.1)
    bd = sqlite3.connect(Rs.banco); bd.execute("DELETE FROM limites"); bd.execute("DELETE FROM codigos_email"); bd.commit()
    outro.post('/api/senha/codigo', {'email': 'reset@teste.com'})
    cod2 = codigo_da_senha('reset@teste.com')
    for i in range(5):
        s, d = outro.post('/api/senha/redefinir', {'email': 'reset@teste.com', 'codigo': '111111', 'nova': 'OutraSenha#2026'})
    ok('depois de 5 erros o código é queimado, mesmo o certo (limite contra adivinhação)', s == 429, str(d))
    s, d = outro.post('/api/senha/redefinir', {'email': 'reset@teste.com', 'codigo': cod2, 'nova': 'OutraSenha#2026'})
    ok('o código certo depois de queimado não funciona', s == 429, str(d))
    bd.execute("UPDATE codigos_email SET expira_em=1"); bd.commit(); bd.close()
    s, d = outro.post('/api/senha/redefinir', {'email': 'reset@teste.com', 'codigo': cod2, 'nova': 'OutraSenha#2026'})
    ok('código vencido é recusado', s in (400, 429), str(d))
    Rs.parar()

    print(f'\n{passou} testes passaram, {falhou} falharam.')
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if falhou else 0)


if __name__ == '__main__':
    main()
