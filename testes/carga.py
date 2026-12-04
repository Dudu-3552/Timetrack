#!/usr/bin/env python3
"""Teste de carga: N funcionários (padrão 500) batendo o ponto ao mesmo tempo, em um banco temporário. Mede tempo e erros.
Uso:  python testes/carga.py [funcionarios] [conexoes_simultaneas]"""
import concurrent.futures as cf, hashlib, http.client, json, os, random, re, sqlite3, statistics, subprocess, sys, tempfile, time

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
N = int(sys.argv[1]) if len(sys.argv) > 1 else 500
SIMULTANEAS = int(sys.argv[2]) if len(sys.argv) > 2 else 60
EMPRESAS = 5
POLITICA = int(re.search(r'^VERSAO_POLITICA = (\d+)', open(os.path.join(RAIZ, 'servidor.py'), encoding='utf-8').read(), re.M).group(1))   # contas de teste já aceitaram a política vigente
PORTA = 18095
TMP = tempfile.mkdtemp(prefix='timetrack-carga-')
BANCO = os.path.join(TMP, 'carga.db')
env = {**os.environ, 'TIMETRACK_BANCO': BANCO, 'TIMETRACK_PORTA': str(PORTA), 'NAO_ABRIR': '1', 'TIMETRACK_VERIFICAR_EMAIL_CADASTRO': 'sim', 'TIMETRACK_PROXY': '1', 'TIMETRACK_BACKUP_HORAS': '0',
       'TIMETRACK_BACKUP_PASTA': os.path.join(TMP, 'bk'), 'TIMETRACK_ADMIN_SENHA': 'SenhaInicial#99'}
srv = subprocess.Popen([sys.executable, os.path.join(RAIZ, 'servidor.py')], env=env, stdout=open(os.path.join(TMP, 'log'), 'w'), stderr=subprocess.STDOUT, cwd=RAIZ)
for _ in range(80):
    time.sleep(0.1)
    try:
        c = http.client.HTTPConnection('127.0.0.1', PORTA, timeout=2); c.request('GET', '/api/saude')
        if c.getresponse().status == 200: break
    except OSError: pass

# ---- popula o banco direto (500 contas de funcionário com 6 capturas de rosto cada, sessões prontas)
rnd = random.Random(7)
bd = sqlite3.connect(BANCO)
agora = int(time.time())
lat0, lng0 = -7.0949, -41.4726
func = []
for e in range(EMPRESAS):
    cur = bd.execute("INSERT INTO usuarios (tipo,nome,email,senha_hash,senha_sal,codigo,criado_em,aceite_em,aceite_versao) VALUES ('empresa',?,?,'x','00',?,1,1,?)", (f'Empresa {e}', f'e{e}@carga.com', f'COD{e}', POLITICA))
    eid = cur.lastrowid
    lid = bd.execute('INSERT INTO locais (empresa_id,nome,endereco,lat,lng,raio) VALUES (?,?,?,?,?,?)', (eid, 'Sede', '', lat0, lng0, 200)).lastrowid
    bd.execute("INSERT INTO sessoes VALUES (?,?,?,?)", (hashlib.sha256(f'empresa-tok{e}'.encode()).hexdigest(), eid, agora, agora + 86400))
    for i in range(N // EMPRESAS):
        base = [rnd.gauss(0, 0.1) for _ in range(128)]
        rostos = [[x + rnd.gauss(0, 0.01) for x in base] for _ in range(6)]
        cur = bd.execute("INSERT INTO usuarios (tipo,nome,email,senha_hash,senha_sal,empresa_id,local_id,rostos,criado_em,aceite_em,aceite_versao,aceite_biometrico) VALUES ('funcionario',?,?,'x','00',?,?,?,1,1,?,1)",
                         (f'Func {e}-{i}', f'f{e}-{i}@carga.com', eid, lid, json.dumps(rostos), POLITICA))
        uid = cur.lastrowid
        bd.execute("INSERT INTO sessoes VALUES (?,?,?,?)", (hashlib.sha256(f'tok{uid}'.encode()).hexdigest(), uid, agora, agora + 86400))
        func.append((uid, base))
bd.commit(); bd.close()
print(f'{len(func)} funcionários em {EMPRESAS} empresas; {SIMULTANEAS} conexões simultâneas\n')


def pedir(metodo, caminho, cookie, corpo=None, ip='10.0.0.1'):
    t = time.perf_counter()
    c = http.client.HTTPConnection('127.0.0.1', PORTA, timeout=60)
    h = {'Cookie': 'tt_sessao=' + cookie, 'X-TimeTrack': '1', 'X-Real-IP': ip, 'Content-Type': 'application/json'}
    c.request(metodo, caminho, json.dumps(corpo) if corpo is not None else None, h)
    r = c.getresponse(); r.read(); c.close()
    return r.status, time.perf_counter() - t


def bater(item):
    uid, base = item
    desc = [x + random.gauss(0, 0.01) for x in base]
    return pedir('POST', '/api/pontos', f'tok{uid}', {'lat': lat0 + random.uniform(-3e-4, 3e-4), 'lng': lng0 + random.uniform(-3e-4, 3e-4), 'precisao': random.randint(5, 30), 'descritor': desc}, ip=f'10.2.{uid // 250}.{uid % 250}')


def painel(e):
    return pedir('GET', '/api/registros?limite=200', f'empresa-tok{e}')


def rodada(nome, itens, fn, trabalhadores):
    t0 = time.perf_counter()
    with cf.ThreadPoolExecutor(trabalhadores) as ex:
        res = list(ex.map(fn, itens))
    total = time.perf_counter() - t0
    lat = sorted(r[1] for r in res)
    codigos = {}
    for s, _ in res: codigos[s] = codigos.get(s, 0) + 1
    print(f'{nome}: {len(res)} pedidos em {total:.1f} s  |  mediana {statistics.median(lat)*1000:.0f} ms  p95 {lat[int(len(lat)*.95)-1]*1000:.0f} ms  máx {lat[-1]*1000:.0f} ms  |  status {codigos}')
    return codigos, lat


try:
    c1, l1 = rodada('Entradas (todos de uma vez)', func, bater, SIMULTANEAS)
    c2, l2 = rodada('Saídas   (todos de uma vez)', func, bater, SIMULTANEAS)
    # painel das empresas atualizando enquanto o pessoal bate ponto
    mix = [('p', f) for f in func[:200]] + [('e', e % EMPRESAS) for e in range(60)]
    random.shuffle(mix)
    c3, l3 = rodada('Mistura: pontos + painéis das empresas', mix, lambda x: bater(x[1]) if x[0] == 'p' else painel(x[1]), SIMULTANEAS)
    bd = sqlite3.connect(BANCO)
    n = bd.execute('SELECT COUNT(*) FROM registros').fetchone()[0]
    integro = bd.execute('PRAGMA integrity_check').fetchone()[0]
    bd.close()
    erros = sum(v for c in (c1, c2, c3) for k, v in c.items() if k >= 500)
    print(f'\nregistros gravados: {n} (esperado {2 * len(func) + 200})  |  integridade do banco: {integro}  |  erros 5xx: {erros}')
    ok = n == 2 * len(func) + 200 and integro == 'ok' and erros == 0 and max(l1 + l2 + l3) < 30
    print('RESULTADO:', 'APROVADO' if ok else 'REPROVADO')
finally:
    srv.terminate(); srv.wait(5)
sys.exit(0 if ok else 1)
