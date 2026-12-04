#!/usr/bin/env python3
"""
TimeTrack – servidor local: entrega o site (HTML/CSS/JS) e a API com banco de dados SQLite.
Uso:  python servidor.py           ->  http://localhost:8080
      python servidor.py --zerar   ->  apaga TODAS as contas e registros e começa do zero
Só usa a biblioteca padrão do Python (nada para instalar). O banco é o arquivo timetrack.db.
Cadastro com verificação de e-mail (código de 6 dígitos): DESLIGADA por padrão (modo de testes). Para ligar: VERIFICAR_EMAIL_CADASTRO=sim e configure o envio (SMTP_*) no configuracao.env.
"""
import base64, hashlib, hmac, http.server, json, math, os, posixpath, queue, re, secrets, shutil, smtplib, socketserver, sqlite3, ssl, sys, threading, time, traceback, webbrowser
from email.message import EmailMessage
from email.utils import formataddr
from http.cookies import SimpleCookie
from urllib.parse import parse_qs, quote, unquote, urlparse
from urllib.request import Request, urlopen

PASTA = os.path.dirname(os.path.abspath(__file__))
ARQUIVOS_CONFIG = [os.path.join(PASTA, 'config_email.env'), os.path.join(PASTA, 'configuracao.env')]   # guardam segredos: nunca são servidos


def configuracao():
    """Configuração do servidor: arquivos configuracao.env / config_email.env (CHAVE=valor por linha) e variáveis TIMETRACK_<CHAVE>.
    As variáveis de ambiente têm prioridade. Lida a cada uso, então editar o arquivo não exige reiniciar (exceto porta/host)."""
    cfg = {}
    for arq in ARQUIVOS_CONFIG:
        try:
            with open(arq, encoding='utf-8-sig') as f:
                for linha in f:
                    linha = linha.strip()
                    if linha and not linha.startswith('#') and '=' in linha:
                        k, v = linha.split('=', 1)
                        cfg[k.strip().upper()] = v.strip().strip('"\'')
        except FileNotFoundError:
            pass
    for k, v in os.environ.items():
        if k.startswith('TIMETRACK_') and v != '':
            cfg[k[10:]] = v
    return cfg


def cfg(chave, padrao=''):
    return configuracao().get(chave, padrao)


def cfg_int(chave, padrao):
    try:
        return int(cfg(chave, padrao))
    except (TypeError, ValueError):
        return padrao


def cfg_float(chave, padrao, minimo, maximo):
    try:
        v = float(str(cfg(chave, padrao)).replace(',', '.'))
    except (TypeError, ValueError):
        return padrao
    return min(max(v, minimo), maximo)


BANCO = cfg('BANCO', os.path.join(PASTA, 'timetrack.db'))
PASTA_BACKUP = cfg('BACKUP_PASTA', os.path.join(PASTA, 'backups'))
HOST = cfg('HOST', os.environ.get('HOST', '127.0.0.1'))
PORTA = cfg_int('PORTA', int(os.environ.get('PORT', 8080)))   # 5500 é a porta do Live Server do VSCode: evitamos para não colidir
PRODUCAO = cfg('PRODUCAO').lower() in ('1', 'sim', 'true', 'on')   # atrás de HTTPS (Nginx): cookie Secure, HSTS, confia no proxy local
CONFIA_PROXY = PRODUCAO or cfg('PROXY').lower() in ('1', 'sim', 'true', 'on')   # lê o IP real do cabeçalho X-Real-IP (só se vier do proxy local)

# Administrador inicial: criado SÓ quando ainda não existe nenhum administrador. Não há senha fixa no código:
# defina TIMETRACK_ADMIN_SENHA ou deixe em branco para o servidor gerar uma senha aleatória (mostrada uma vez no terminal).
ADMIN_NOME = 'Administrador'
ADMIN_EMAIL_PADRAO = 'eduardo.so.vm2018@gmail.com'

# ---- Reconhecimento facial (face-api.js: descritor de 128 números; "distância" menor = rostos mais parecidos) ----
# Medido com os modelos deste projeto (fotos de cenas, luzes e expressões bem diferentes, que é mais difícil que uma webcam):
#   • mesma pessoa, comparada pela média das 2 capturas de frente (veja distancia_modelo): 0,40 a 0,56 (94% até 0,55)
#   • pessoas DIFERENTES na mesma foto: a partir de 0,60 (metade acima de 0,78)
# O padrão 0,50 deixa folga contra rostos diferentes; se o DONO da conta for barrado com frequência na webcam real, suba aos poucos
# (0,52 ... 0,55) em configuracao.env com  LIMIAR_ROSTO=0.54  — quanto maior, menos recusas do dono e mais risco de aceitar alguém parecido.
LIMIAR_PONTO = cfg_float('LIMIAR_ROSTO', 0.50, 0.35, 0.56)   # ponto/login: acima disso o rosto NÃO é aceito (antes 0,58 + confirmação por senha até 0,75: deixava rostos diferentes passarem)
LIMIAR_DUPLICADO = min(LIMIAR_PONTO + 0.05, 0.56)  # cadastro: rosto parecido assim com o de OUTRA conta é recusado (a mesma pessoa não cria duas contas)
LIMIAR_ATUALIZAR = LIMIAR_PONTO + 0.12             # "Atualizar meu rosto": o novo rosto precisa ser da MESMA pessoa já cadastrada (senão qualquer um trocaria o rosto da conta)
LIMIAR_APRENDER = LIMIAR_PONTO - 0.08              # só rostos MUITO parecidos com o cadastrado viram modelo guardado (o sistema aprende a aparência do dia a dia sem "abrir a porta")
LIMIAR_OCULOS = 0.58                                # cadastro com óculos: cada captura com óculos precisa ficar a esta distância (no máximo) de alguma captura de frente sem óculos
MARGEM_ROSTO = 0.06                # login facial / ponto: o rosto precisa ser claramente mais parecido com esta conta do que com a de outro colega
MAX_APRENDIDOS = 7                 # além das capturas do cadastro, guarda as 7 mais recentes
CAPTURAS_CADASTRO = 6              # o cadastro pede 6 capturas, nesta ordem: frente, direita, esquerda, frente, direita, esquerda (veja POSES em facial.js)
POSICOES_FRENTE = (0, 3)           # posições das capturas de FRENTE no cadastro; depois delas (6 em diante) ficam as aprendidas, sempre de frente
TENTATIVAS_ROSTO = (10, 600)       # no máximo 10 tentativas de rosto por conta a cada 10 minutos (impede "chutar" rostos até um passar)
PRECISAO_MAX = 100                 # metros de imprecisão do GPS aceitos a mais no raio (antes 50: PCs com Wi-Fi ficavam de fora)
CARGA_PADRAO_MIN = 480             # carga horária diária padrão: 8 h
CARGA_MAX_MIN = 480                # máximo permitido por dia: 8 h (jornada normal da CLT). O que passar disso é HORA EXTRA
CARGA_MIN_MIN = 60                 # mínimo aceito: 1 h por dia
SALARIO_MINIMO = cfg_float('SALARIO_MINIMO', 1621.00, 1.0, 1_000_000.0)   # R$: menor salário base aceito. Muda todo ano: ajuste em configuracao.env (SALARIO_MINIMO=1621.00)
SALARIO_MAXIMO = 1_000_000.00      # R$: só para barrar erro de digitação
VERSAO_BANCO = 8                   # muda quando o esquema do banco muda (PRAGMA user_version)
VERSAO_POLITICA = 3                # versão da Política de Privacidade/Termos aceita pelo usuário. Aumente quando o texto mudar: todos precisam aceitar de novo
MAX_TURNO_MS = 16 * 3600 * 1000    # entrada sem saída há mais que isso = esquecimento de saída
DIAS_SESSAO = 14
COOKIE_SESSAO = 'tt_sessao'
SENHA_MIN = 8
ITER_SENHA = 600_000               # PBKDF2-SHA256 (recomendação atual da OWASP); hashes antigos (200 mil) são atualizados no próximo login
ITER_LEGADO = 200_000
RETENCAO_ANOS = cfg_int('RETENCAO_ANOS', 5)       # registros de ponto mais antigos que isso são apagados pela rotina diária
BACKUP_MANTER = cfg_int('BACKUP_MANTER', 14)      # quantos backups automáticos ficam guardados
BACKUP_HORAS = cfg_int('BACKUP_HORAS', 24)        # de quantas em quantas horas o servidor faz backup (0 = desligado)
LETRAS_CODIGO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

# Verificação de e-mail no cadastro: o servidor envia um código numérico e só cria a conta depois que ele for digitado
CODIGO_EMAIL_DIGITOS = 6
CODIGO_EMAIL_VALIDADE_MS = 10 * 60 * 1000      # o código vale 10 minutos
CODIGO_EMAIL_REENVIO_S = 60                    # só dá para pedir outro código depois de 60 s
CODIGO_EMAIL_MAX_TENTATIVAS = 5                # 5 tentativas por código; depois disso precisa pedir outro
PROVA_EMAIL_VALIDADE_MS = 30 * 60 * 1000       # depois de confirmado, o e-mail pode ser usado no cadastro por 30 minutos

ESQUEMA = """
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo TEXT NOT NULL CHECK (tipo IN ('admin','empresa','funcionario')),
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  senha_hash TEXT NOT NULL,
  senha_sal TEXT NOT NULL,
  ativo INTEGER NOT NULL DEFAULT 1,
  empresa_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,   -- funcionário -> empresa
  local_id INTEGER REFERENCES locais(id) ON DELETE SET NULL,       -- local escolhido pela empresa
  codigo TEXT UNIQUE,                                              -- código de convite da empresa
  rostos TEXT,                                                     -- JSON: lista de descritores faciais
  carga_min INTEGER NOT NULL DEFAULT 480,                          -- carga horária diária em minutos (funcionário) ou padrão da empresa para novos funcionários
  criado_em INTEGER NOT NULL,
  senha_iter INTEGER NOT NULL DEFAULT 200000,                      -- iterações do PBKDF2 desta senha (hashes antigos são atualizados no login)
  trocar_senha INTEGER NOT NULL DEFAULT 0,                         -- 1 = precisa trocar a senha antes de usar o sistema
  aceite_em INTEGER, aceite_versao INTEGER,                        -- aceite da Política de Privacidade e dos Termos (LGPD)
  aceite_biometrico INTEGER NOT NULL DEFAULT 0,                    -- consentimento específico: rosto e localização no ponto
  removido_em INTEGER,                                             -- conta encerrada e anonimizada (os pontos ficam até o fim da retenção)
  salario_centavos INTEGER,                                        -- funcionário: salário base mensal em centavos (NULL = a empresa ainda não definiu)
  pagamento TEXT,                                                  -- empresa: regras de pagamento em JSON (hora extra, desconto, dias de trabalho, folgas). NULL = padrão
  vinculo_em INTEGER                                               -- funcionário: quando entrou na empresa (descontos só valem a partir daí)
);
CREATE TABLE IF NOT EXISTS locais (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  empresa_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome TEXT NOT NULL, endereco TEXT NOT NULL DEFAULT '',
  lat REAL NOT NULL, lng REAL NOT NULL, raio INTEGER NOT NULL DEFAULT 100
);
CREATE TABLE IF NOT EXISTS sessoes (
  token TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  criado_em INTEGER NOT NULL, expira_em INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS registros (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  funcionario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  empresa_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('entrada','saida')),
  data INTEGER NOT NULL,                                           -- milissegundos (UTC)
  local_nome TEXT NOT NULL DEFAULT '', lat REAL, lng REAL, distancia INTEGER,
  manual INTEGER NOT NULL DEFAULT 0,
  metodo TEXT NOT NULL DEFAULT 'rosto',                            -- 'rosto' (sempre, hoje) ou 'senha' (só em pontos antigos, de quando havia confirmação por senha)
  precisao INTEGER, dist_rosto REAL,                               -- auditoria: precisão do GPS informada e distância do rosto
  ip TEXT, agente TEXT,                                            -- auditoria: de onde veio o ponto (nunca exibidos nas telas)
  alerta TEXT NOT NULL DEFAULT '',                                 -- sinais suspeitos separados por vírgula (veja sinais_do_ponto)
  assinatura TEXT                                                  -- hash da captura do rosto: a mesma captura nunca é aceita duas vezes (replay)
);
CREATE INDEX IF NOT EXISTS ix_reg_func ON registros(funcionario_id, data);
CREATE INDEX IF NOT EXISTS ix_reg_emp ON registros(empresa_id, data);
CREATE UNIQUE INDEX IF NOT EXISTS ix_reg_ass ON registros(funcionario_id, assinatura) WHERE assinatura IS NOT NULL;
CREATE TABLE IF NOT EXISTS limites (                               -- tentativas recentes (login etc.): sobrevivem a reinícios
  chave TEXT NOT NULL, quando REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_limites ON limites(chave, quando);
CREATE TABLE IF NOT EXISTS codigos_email (
  email TEXT PRIMARY KEY,
  codigo_hash TEXT NOT NULL, sal TEXT NOT NULL,                    -- o código nunca é guardado em texto puro
  expira_em INTEGER NOT NULL, enviado_em INTEGER NOT NULL,         -- milissegundos (UTC)
  tentativas INTEGER NOT NULL DEFAULT 0,
  verificado_em INTEGER, prova_hash TEXT                           -- preenchidos quando o código certo é digitado
);
"""


# ====================================================================== utilidades
class Erro(Exception):
    def __init__(self, status, msg, **extra):
        super().__init__(msg)
        self.status, self.msg, self.extra = status, msg, extra


def agora_ms():
    return int(time.time() * 1000)


def abrir_banco():
    bd = sqlite3.connect(BANCO, timeout=30)
    bd.row_factory = sqlite3.Row
    bd.execute('PRAGMA foreign_keys=ON')
    return bd


def hash_senha(senha, sal=None, iteracoes=ITER_SENHA):
    sal = sal or secrets.token_hex(16)
    h = hashlib.pbkdf2_hmac('sha256', senha.encode('utf-8'), bytes.fromhex(sal), iteracoes).hex()
    return h, sal


def senha_confere(senha, h, sal, iteracoes=ITER_LEGADO):
    return hmac.compare_digest(hash_senha(senha, sal, iteracoes)[0], h)


def senha_do_usuario_confere(senha, u):
    return senha_confere(senha, u['senha_hash'], u['senha_sal'], u['senha_iter'])


def gravar_senha(bd, uid, senha, trocar=False):
    """Grava uma senha nova (hash forte), derruba nenhuma sessão por si só (quem chama decide) e marca se precisa trocar."""
    h, sal = hash_senha(senha)
    bd.execute('UPDATE usuarios SET senha_hash=?, senha_sal=?, senha_iter=?, trocar_senha=? WHERE id=?', (h, sal, ITER_SENHA, 1 if trocar else 0, uid))


def hash_token(t):
    return hashlib.sha256(t.encode()).hexdigest()


def distancia_m(lat1, lng1, lat2, lng2):  # Haversine
    rad = math.radians
    a = math.sin(rad(lat2 - lat1) / 2) ** 2 + math.cos(rad(lat1)) * math.cos(rad(lat2)) * math.sin(rad(lng2 - lng1) / 2) ** 2
    return 6371000 * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def distancia_rostos(a, b):
    return math.dist(a, b)             # implementação em C: ~20x mais rápida que somar em Python (importa com centenas de funcionários)


def limitar(chave, maximo=8, janela=60):
    """Limita tentativas por chave: no máximo `maximo` a cada `janela` segundos. Fica no banco (conexão própria, gravação imediata),
    então vale para vários processos e continua valendo se o servidor reiniciar. Chame ANTES de qualquer escrita do pedido."""
    t = time.time()
    bd = sqlite3.connect(BANCO, timeout=10)
    try:
        n = bd.execute('SELECT COUNT(*) FROM limites WHERE chave=? AND quando>?', (chave, t - janela)).fetchone()[0]
        if n >= maximo:
            raise Erro(429, 'Muitas tentativas. Aguarde um pouco e tente de novo.')
        bd.execute('INSERT INTO limites (chave, quando) VALUES (?,?)', (chave, t))
        bd.commit()
    finally:
        bd.close()


_TENTATIVAS = {}
_TRAVA_TENTATIVAS = threading.Lock()


def limitar_rapido(chave, maximo, janela):
    """Limite de tentativas SÓ EM MEMÓRIA (sem gravar no banco): usado no ponto, onde centenas de pessoas batem ao mesmo tempo e uma gravação
    a mais por pedido faria o SQLite travar. Perde a contagem se o servidor reiniciar, o que não ajuda quem quer chutar rostos."""
    t = time.time()
    with _TRAVA_TENTATIVAS:
        recentes = [x for x in _TENTATIVAS.get(chave, ()) if x > t - janela]
        if len(recentes) >= maximo:
            _TENTATIVAS[chave] = recentes
            raise Erro(429, 'Muitas tentativas de reconhecimento. Aguarde alguns minutos e tente de novo.')
        recentes.append(t)
        _TENTATIVAS[chave] = recentes
        if len(_TENTATIVAS) > 20000:                     # limpeza: tira quem já não tem tentativas na janela
            for k in [k for k, v in _TENTATIVAS.items() if not v or v[-1] <= t - janela]:
                del _TENTATIVAS[k]


SENHAS_FRACAS = {'12345678', '123456789', '1234567890', 'password', 'senha123', 'senha1234', 'qwertyui', 'qwerty123', 'abc12345', 'admin123', 'admin1234', '11111111', 'iloveyou', 'timetrack', 'timetrack123', 'mudar123', 'trocar123'}
EMAIL_RX = re.compile(r'^[^@\s]+@[^@\s]+\.[^@\s]+$')


def texto(v, rotulo, maximo=120, obrigatorio=True):
    v = v.strip() if isinstance(v, str) else ''
    if obrigatorio and not v:
        raise Erro(400, f'Informe {rotulo}.')
    if len(v) > maximo:
        raise Erro(400, f'{rotulo[0].upper() + rotulo[1:]} é longo demais.')
    return v


def valida_email(v):
    v = texto(v, 'o e-mail', 160).lower()
    if not EMAIL_RX.match(v):
        raise Erro(400, 'E-mail inválido.')
    return v


def valida_senha(v):
    if not isinstance(v, str) or len(v) < SENHA_MIN:
        raise Erro(400, f'A senha precisa ter pelo menos {SENHA_MIN} caracteres.')
    if len(v) > 200:
        raise Erro(400, 'Senha longa demais.')
    if v.lower() in SENHAS_FRACAS or len(set(v)) < 3:
        raise Erro(400, 'Essa senha é fácil demais de adivinhar. Escolha outra.')
    return v


def valida_descritor(d):
    if not (isinstance(d, list) and len(d) == 128 and all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in d)):
        raise Erro(400, 'Dados do rosto inválidos.')
    d = [float(x) for x in d]
    if not all(math.isfinite(x) for x in d) or math.sqrt(sum(x * x for x in d)) < 0.1:
        raise Erro(400, 'Dados do rosto inválidos.')
    return d


def valida_rostos(lista):
    """Confere o formato E se todas as capturas são da mesma pessoa (evita misturar dois rostos)."""
    if not (isinstance(lista, list) and 3 <= len(lista) <= 12):
        raise Erro(400, 'Rosto não capturado direito. Tente novamente.')
    descr = [valida_descritor(d) for d in lista]
    base, extras = descr[:CAPTURAS_CADASTRO], descr[CAPTURAS_CADASTRO:]   # base = as 6 do cadastro (sem óculos); extras = capturas de frente COM óculos (opcionais)
    centro = media_de(base)
    if any(distancia_rostos(d, centro) > 0.5 for d in base):   # poses diferentes se afastam um pouco do centro
        raise Erro(400, 'As capturas não parecem ser da mesma pessoa. Fique sozinho(a) diante da câmera e tente de novo.')
    frente = modelos_frontais(base)
    if len(frente) >= 2 and max(distancia_rostos(a, b) for a in frente for b in frente) > 0.45:
        raise Erro(400, 'As capturas de frente não parecem ser da mesma pessoa. Fique sozinho(a) diante da câmera e tente de novo.')
    # Óculos mudam bastante o rosto para o modelo: as capturas com óculos podem ficar mais longe das sem óculos, mas
    # ainda precisam ser da mesma pessoa (perto de alguma captura de frente) e parecidas entre si.
    for e in extras:
        if min(distancia_rostos(e, f) for f in frente) > LIMIAR_OCULOS:
            raise Erro(400, 'As capturas com óculos não parecem ser da mesma pessoa. Fique sozinho(a) diante da câmera e tente de novo.')
    if len(extras) >= 2 and max(distancia_rostos(a, b) for a in extras for b in extras) > 0.45:
        raise Erro(400, 'As capturas com óculos não parecem ser da mesma pessoa. Fique sozinho(a) diante da câmera e tente de novo.')
    return descr


def media_de(descritores):
    return [sum(col) / len(descritores) for col in zip(*descritores)]


def modelos_frontais(guardados):
    """As capturas de FRENTE de uma conta: as do cadastro (posições 0 e 3) e as aprendidas no dia a dia (6 em diante).
    A verificação sempre captura de frente, então é só com elas que se compara: as capturas viradas para os lados são
    mais "soltas" e deixariam um rosto diferente chegar perto por acaso. Contas com poucas capturas usam todas."""
    frente = [guardados[i] for i in POSICOES_FRENTE if i < len(guardados)] + list(guardados[CAPTURAS_CADASTRO:])
    return frente or list(guardados)


def distancia_modelo(d, guardados):
    """Distância entre uma captura e o rosto cadastrado de uma conta: média das 2 capturas de frente mais próximas (ou da única).
    Usar a média (e não só a melhor) impede que uma captura ruim do cadastro, por sorte, aceite um rosto diferente."""
    dist = sorted(distancia_rostos(d, f) for f in modelos_frontais(guardados))
    return sum(dist[:2]) / len(dist[:2])


def captura_de_frente(descritores):
    """Resume as capturas do cadastro num único descritor (média das de frente), para comparar com outras contas."""
    return media_de(modelos_frontais(descritores))


def dono_do_rosto(bd, d, ignorar_id=None, empresa_id=None, limite=None, com_distancia=False):
    """Se este rosto (descritor único) é parecido demais com o de OUTRA conta (ativa ou não), devolve essa conta; senão None.
    Com empresa_id, só olha as contas dessa empresa (bem mais rápido: é o que o ponto do dia a dia usa)."""
    limite = LIMIAR_DUPLICADO if limite is None else limite
    filtro, args = ('AND empresa_id=?', (ignorar_id or 0, empresa_id)) if empresa_id else ('', (ignorar_id or 0,))
    melhor = None
    for u in bd.execute(f'SELECT id, nome, rostos FROM usuarios WHERE rostos IS NOT NULL AND id<>? {filtro}', args):
        dist = distancia_modelo(d, json.loads(u['rostos']))
        if dist <= limite and (melhor is None or dist < melhor[1]):
            melhor = (u, dist)
    if com_distancia:
        return melhor
    return melhor[0] if melhor else None


def exigir_rosto_livre(bd, descritores, ignorar_id=None):
    alvos = [captura_de_frente(descritores[:CAPTURAS_CADASTRO])] + list(descritores[CAPTURAS_CADASTRO:])   # o rosto sem óculos (média) e cada captura com óculos
    if any(dono_do_rosto(bd, a, ignorar_id) for a in alvos):
        raise Erro(409, 'Este rosto já está cadastrado em outra conta. Cada pessoa só pode ter uma conta de funcionário.')


def numero(v, rotulo, minimo=None, maximo=None):
    try:
        n = float(v)
    except (TypeError, ValueError):
        raise Erro(400, f'{rotulo} inválido.')
    if math.isnan(n) or (minimo is not None and n < minimo) or (maximo is not None and n > maximo):
        raise Erro(400, f'{rotulo} inválido.')
    return n


def inteiro_ou_none(v):
    if v in (None, '', 0, '0'):
        return None
    try:
        return int(v)
    except (TypeError, ValueError):
        raise Erro(400, 'Identificador inválido.')


def publico(u):
    return {'id': u['id'], 'tipo': u['tipo'], 'nome': u['nome'], 'email': u['email'], 'ativo': bool(u['ativo']),
            'empresa_id': u['empresa_id'], 'local_id': u['local_id'], 'tem_rosto': bool(u['rostos']),
            'carga_min': u['carga_min'], 'criado_em': u['criado_em'],
            'salario_base': salario_reais(u) if u['tipo'] == 'funcionario' else None, 'vinculo_em': u['vinculo_em'],
            'trocar_senha': bool(u['trocar_senha']),
            'precisa_aceite': u['tipo'] != 'admin' and u['aceite_versao'] != VERSAO_POLITICA}


POLITICA_PADRAO = {
    'extra_modo': 'percentual',   # 'percentual' = adicional sobre o valor da hora normal · 'valor' = R$ fixos por hora extra
    'extra_valor': 50.0,          # 50 = hora extra paga 50% a mais que a hora normal (mínimo da Constituição, art. 7º, XVI)
    'desc_ativo': False,          # calcular desconto de salário por horas não trabalhadas?
    'desc_modo': 'percentual',    # 'percentual' = % do valor da hora normal por hora faltante (100 = hora inteira) · 'valor' = R$ fixos por hora faltante
    'desc_valor': 100.0,
    'desc_desde': None,           # ms: os descontos só valem a partir deste dia (definido ao ligar; não pune o passado)
    'dias_semana': [1, 2, 3, 4, 5],   # dias em que se espera trabalho (0 = domingo ... 6 = sábado)
    'folgas': [],                 # [{'data': 'AAAA-MM-DD', 'nome': 'Natal'}]: dias sem expediente (feriados, recesso)
}
EXTRA_PERCENTUAL_MAX, DESC_PERCENTUAL_MAX, VALOR_HORA_MAX, FOLGAS_MAX = 300.0, 100.0, 1000.0, 120


def brl(v):
    """R$ 1.621,00 (para mensagens)."""
    return 'R$ ' + f'{v:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')


def politica_da_empresa(u):
    """Regras de pagamento da empresa, completando com o padrão o que faltar (u = linha da empresa em usuarios)."""
    p = dict(POLITICA_PADRAO)
    try:
        guardada = json.loads(u['pagamento']) if u['pagamento'] else {}
        if isinstance(guardada, dict):
            p.update({k: v for k, v in guardada.items() if k in POLITICA_PADRAO})
    except (ValueError, TypeError):
        pass
    return p


def dados_pagamento(u):
    """O que as telas recebem junto da empresa: as regras de pagamento e o salário mínimo."""
    return {'pagamento': politica_da_empresa(u), 'salario_minimo': SALARIO_MINIMO}


def valor_reais(v, rotulo, maximo):
    """Aceita número ou texto (1621,50 / 1.621,50 / 1621.50). Devolve float com 2 casas."""
    if isinstance(v, bool):
        raise Erro(400, f'{rotulo} inválido.')
    if isinstance(v, str):
        t = v.replace('R$', '').replace(' ', '').strip()
        if ',' in t:
            t = t.replace('.', '').replace(',', '.')
        v = t
    return round(numero(v, rotulo, 0, maximo), 2)


def valida_salario(v):
    """Salário base mensal em centavos. Vazio = sem salário definido. Nunca abaixo do salário mínimo."""
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    reais = valor_reais(v, 'Salário base', SALARIO_MAXIMO)
    if reais < SALARIO_MINIMO:
        raise Erro(400, f'O salário base não pode ser menor que o salário mínimo ({brl(SALARIO_MINIMO)}).')
    return int(round(reais * 100))


def salario_reais(u):
    return u['salario_centavos'] / 100 if u['salario_centavos'] else None


def valida_politica(b, atual):
    """Valida o que a empresa enviou (pode ser só parte dos campos) e devolve as regras completas."""
    n = dict(atual)
    if 'extra_modo' in b or 'extra_valor' in b:
        modo = b.get('extra_modo', n['extra_modo'])
        if modo not in ('percentual', 'valor'):
            raise Erro(400, 'Escolha como pagar a hora extra: porcentagem ou valor fixo.')
        n['extra_modo'] = modo
        n['extra_valor'] = valor_reais(b.get('extra_valor', n['extra_valor']), 'O valor da hora extra',
                                       EXTRA_PERCENTUAL_MAX if modo == 'percentual' else VALOR_HORA_MAX)
    if 'desc_modo' in b or 'desc_valor' in b:
        modo = b.get('desc_modo', n['desc_modo'])
        if modo not in ('percentual', 'valor'):
            raise Erro(400, 'Escolha como descontar: porcentagem por hora ou valor fixo por hora.')
        n['desc_modo'] = modo
        n['desc_valor'] = valor_reais(b.get('desc_valor', n['desc_valor']), 'O valor do desconto',
                                      DESC_PERCENTUAL_MAX if modo == 'percentual' else VALOR_HORA_MAX)
    if 'desc_ativo' in b:
        ativo = b['desc_ativo']
        if not isinstance(ativo, bool):
            raise Erro(400, 'Opção de desconto inválida.')
        if ativo and not n['desc_ativo']:
            n['desc_desde'] = agora_ms()          # ligou agora: o passado não é cobrado
        if not ativo:
            n['desc_desde'] = None
        n['desc_ativo'] = ativo
    if 'dias_semana' in b:
        dias = b['dias_semana']
        if not isinstance(dias, list) or not all(isinstance(d, int) and not isinstance(d, bool) and 0 <= d <= 6 for d in dias):
            raise Erro(400, 'Dias de trabalho inválidos.')
        if not dias:
            raise Erro(400, 'Marque pelo menos um dia de trabalho na semana.')
        n['dias_semana'] = sorted(set(dias))
    if 'folgas' in b:
        lista = b['folgas']
        if not isinstance(lista, list) or len(lista) > FOLGAS_MAX:
            raise Erro(400, f'Lista de folgas inválida (máximo de {FOLGAS_MAX}).')
        vistos, folgas = set(), []
        for f in lista:
            if not isinstance(f, dict):
                raise Erro(400, 'Lista de folgas inválida.')
            data = str(f.get('data') or '')
            try:
                if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', data):
                    raise ValueError
                time.strptime(data, '%Y-%m-%d')
            except ValueError:
                raise Erro(400, 'Data de folga inválida.')
            if data in vistos:
                continue
            vistos.add(data)
            folgas.append({'data': data, 'nome': texto(f.get('nome'), 'o nome da folga', 60, False)})
        n['folgas'] = sorted(folgas, key=lambda f: f['data'])
    return n


def valida_carga(v):
    """Carga horária diária em minutos. A lei (CLT) limita a jornada normal a 8 h por dia; o excedente é hora extra."""
    try:
        m = int(round(float(v)))
    except (TypeError, ValueError):
        raise Erro(400, 'Informe a carga horária diária (em horas).')
    if m > CARGA_MAX_MIN:
        raise Erro(400, 'A carga horária diária não pode passar de 8 horas (limite da jornada normal no Brasil). O tempo trabalhado além da carga definida conta como hora extra.')
    if m < CARGA_MIN_MIN:
        raise Erro(400, 'A carga horária diária precisa ser de pelo menos 1 hora.')
    return m


def reg_json(r):
    return {k: r[k] for k in ('id', 'funcionario_id', 'funcionario_nome', 'empresa_id', 'tipo', 'data', 'local_nome',
                              'lat', 'lng', 'distancia', 'manual', 'metodo', 'alerta')}


def local_json(l):
    return {k: l[k] for k in ('id', 'empresa_id', 'nome', 'endereco', 'lat', 'lng', 'raio')}


def novo_codigo(bd):
    while True:
        c = ''.join(secrets.choice(LETRAS_CODIGO) for _ in range(6))
        if not bd.execute('SELECT 1 FROM usuarios WHERE codigo=?', (c,)).fetchone():
            return c


def estado_ponto(bd, uid):
    """Qual é o próximo ponto do funcionário (entrada/saída) e desde quando está trabalhando."""
    ult = bd.execute('SELECT tipo, data FROM registros WHERE funcionario_id=? ORDER BY data DESC, id DESC LIMIT 1', (uid,)).fetchone()
    if ult and ult['tipo'] == 'entrada' and agora_ms() - ult['data'] <= MAX_TURNO_MS:
        return 'saida', ult['data']
    return 'entrada', None


def criar_sessao(bd, uid):
    t, agora = secrets.token_urlsafe(32), int(time.time())
    bd.execute('DELETE FROM sessoes WHERE expira_em < ?', (agora,))
    bd.execute('INSERT INTO sessoes VALUES (?,?,?,?)', (hash_token(t), uid, agora, agora + DIAS_SESSAO * 86400))
    return t


def limpar_empresa(bd, eid):
    """Desvincula os funcionários e apaga os locais de uma empresa (ao excluí-la ou mudar o tipo da conta)."""
    bd.execute('UPDATE usuarios SET empresa_id=NULL, local_id=NULL, salario_centavos=NULL, vinculo_em=NULL WHERE empresa_id=?', (eid,))
    bd.execute('DELETE FROM locais WHERE empresa_id=?', (eid,))


def primeiro_local(bd, eid):
    r = bd.execute('SELECT id FROM locais WHERE empresa_id=? ORDER BY id LIMIT 1', (eid,)).fetchone()
    return r['id'] if r else None


def apagar_arquivos_banco():
    for sufixo in ('', '-wal', '-shm', '-journal'):
        try:
            os.remove(BANCO + sufixo)
        except FileNotFoundError:
            pass


def guardar_banco_antigo():
    """Em vez de APAGAR um banco que não dá para atualizar, guarda uma cópia ao lado (timetrack.db.antigo-<data>.bak)."""
    destino = f"{BANCO}.antigo-{time.strftime('%Y%m%d-%H%M%S')}.bak"
    shutil.move(BANCO, destino)
    for sufixo in ('-wal', '-shm', '-journal'):
        try:
            os.remove(BANCO + sufixo)
        except FileNotFoundError:
            pass
    return destino


def restringir(caminho, modo=0o600):
    """Só o dono do arquivo lê (o banco tem dados pessoais). No Windows isso é ignorado."""
    try:
        os.chmod(caminho, modo)
    except OSError:
        pass


# ---------------------------------------------------------------------- backups
def banco_integro(arquivo):
    try:
        bd = sqlite3.connect(arquivo)
        try:
            return bd.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
        finally:
            bd.close()
    except sqlite3.Error:
        return False


def fazer_backup(motivo='auto'):
    """Cópia consistente do banco (API de backup do SQLite: pode rodar com o servidor ligado), conferida e com permissão restrita.
    Devolve o caminho. Só os backups automáticos são podados (ficam os BACKUP_MANTER mais recentes)."""
    os.makedirs(PASTA_BACKUP, exist_ok=True)
    restringir(PASTA_BACKUP, 0o700)
    base = time.strftime('timetrack-%Y%m%d-%H%M%S') + ('' if motivo == 'auto' else '-' + motivo)
    destino, n = os.path.join(PASTA_BACKUP, base + '.db'), 1
    while os.path.exists(destino):
        n += 1
        destino = os.path.join(PASTA_BACKUP, f'{base}-{n}.db')
    origem = sqlite3.connect(BANCO, timeout=30)
    copia = sqlite3.connect(destino)
    try:
        origem.backup(copia)
    finally:
        copia.close()
        origem.close()
    if not banco_integro(destino):
        os.remove(destino)
        raise RuntimeError('o backup gerado não passou na verificação de integridade')
    restringir(destino)
    if motivo == 'auto':
        antigos = sorted(f for f in os.listdir(PASTA_BACKUP) if re.fullmatch(r'timetrack-\d{8}-\d{6}(-\d+)?\.db', f))
        for f in antigos[:-BACKUP_MANTER] if BACKUP_MANTER > 0 else []:
            try:
                os.remove(os.path.join(PASTA_BACKUP, f))
            except OSError:
                pass
    return destino


def restaurar_backup(arquivo):
    """Restaura um backup por cima do banco atual (com o servidor DESLIGADO). Antes, guarda uma cópia do banco atual."""
    if not os.path.isfile(arquivo):
        sys.exit(f'Arquivo não encontrado: {arquivo}')
    if not banco_integro(arquivo):
        sys.exit('Esse arquivo está corrompido (falhou na verificação de integridade). Nada foi alterado.')
    tmp = sqlite3.connect(arquivo)
    versao = tmp.execute('PRAGMA user_version').fetchone()[0]
    tmp.close()
    if versao > VERSAO_BANCO:
        sys.exit('Esse backup é de uma versão mais nova do TimeTrack. Atualize o programa antes de restaurar.')
    if os.path.exists(BANCO):
        print('Cópia do banco atual guardada em:', fazer_backup('antes-restaurar'))
    for sufixo in ('-wal', '-shm', '-journal'):
        try:
            os.remove(BANCO + sufixo)
        except FileNotFoundError:
            pass
    origem, destino = sqlite3.connect(arquivo), sqlite3.connect(BANCO)
    try:
        origem.backup(destino)
    finally:
        destino.close()
        origem.close()
    restringir(BANCO)
    print(f'Banco restaurado a partir de {arquivo}. Inicie o servidor normalmente.')


def manutencao():
    """Rotina em segundo plano (ao iniciar e a cada hora): apaga o que expirou, aplica a retenção de dados e faz o backup agendado."""
    while True:
        try:
            bd = abrir_banco()
            agora = int(time.time())
            bd.execute('DELETE FROM sessoes WHERE expira_em < ?', (agora,))
            bd.execute('DELETE FROM limites WHERE quando < ?', (agora - 86400,))
            bd.execute('DELETE FROM codigos_email WHERE enviado_em < ?', (agora_ms() - 3600 * 1000,))
            corte = agora_ms() - RETENCAO_ANOS * 365 * 86400 * 1000
            if RETENCAO_ANOS > 0:
                n = bd.execute('DELETE FROM registros WHERE data < ?', (corte,)).rowcount
                if n:
                    print(f'Retenção: {n} registro(s) de ponto com mais de {RETENCAO_ANOS} anos foram apagados.')
            bd.execute('DELETE FROM usuarios WHERE removido_em IS NOT NULL AND NOT EXISTS (SELECT 1 FROM registros r WHERE r.funcionario_id=usuarios.id)')
            bd.commit()
            bd.close()
            if BACKUP_HORAS > 0:
                recentes = [os.path.getmtime(os.path.join(PASTA_BACKUP, f)) for f in (os.listdir(PASTA_BACKUP) if os.path.isdir(PASTA_BACKUP) else [])
                            if re.fullmatch(r'timetrack-\d{8}-\d{6}(-\d+)?\.db', f)]
                if not recentes or time.time() - max(recentes) >= BACKUP_HORAS * 3600:
                    print('Backup automático:', fazer_backup())
        except Exception as e:                      # a rotina nunca derruba o servidor
            print(f'Manutenção falhou ({type(e).__name__}): {e}')
        time.sleep(3600)


# ---------------------------------------------------------------------- banco: criação e atualização
def garantir_coluna(bd, tabela, coluna, definicao):
    if coluna not in [r[1] for r in bd.execute(f'PRAGMA table_info({tabela})')]:
        bd.execute(f'ALTER TABLE {tabela} ADD COLUMN {coluna} {definicao}')


def migrar_banco(versao):
    """Atualiza um banco existente sem perder contas nem registros (quem chama já fez um backup antes)."""
    bd = sqlite3.connect(BANCO)
    if versao < 4:
        garantir_coluna(bd, 'registros', 'metodo', "TEXT NOT NULL DEFAULT 'rosto'")
        print('Banco atualizado para a versão 4 (contas e registros mantidos).')
    if versao < 5:
        garantir_coluna(bd, 'usuarios', 'carga_min', f'INTEGER NOT NULL DEFAULT {CARGA_PADRAO_MIN}')
        print('Banco atualizado para a versão 5 (carga horária; contas e registros mantidos).')
    if versao < 6:
        print('Banco atualizado para a versão 6 (verificação de e-mail; contas e registros mantidos).')
    if versao < 7:
        for col, defin in (('senha_iter', f'INTEGER NOT NULL DEFAULT {ITER_LEGADO}'), ('trocar_senha', 'INTEGER NOT NULL DEFAULT 0'),
                           ('aceite_em', 'INTEGER'), ('aceite_versao', 'INTEGER'), ('aceite_biometrico', 'INTEGER NOT NULL DEFAULT 0'), ('removido_em', 'INTEGER')):
            garantir_coluna(bd, 'usuarios', col, defin)
        for col, defin in (('precisao', 'INTEGER'), ('dist_rosto', 'REAL'), ('ip', 'TEXT'), ('agente', 'TEXT'),
                           ('alerta', "TEXT NOT NULL DEFAULT ''"), ('assinatura', 'TEXT')):
            garantir_coluna(bd, 'registros', col, defin)
        bd.execute("UPDATE usuarios SET trocar_senha=1 WHERE tipo='admin'")       # administradores trocam a senha no próximo login
        print('Banco atualizado para a versão 7 (segurança, LGPD e auditoria; contas e registros mantidos).')
        print('  → o administrador vai precisar trocar a senha no próximo login; funcionários e empresas aceitam a Política de Privacidade.')
    if versao < 8:
        garantir_coluna(bd, 'usuarios', 'salario_centavos', 'INTEGER')
        garantir_coluna(bd, 'usuarios', 'pagamento', 'TEXT')
        garantir_coluna(bd, 'usuarios', 'vinculo_em', 'INTEGER')
        bd.execute("UPDATE usuarios SET vinculo_em=criado_em WHERE tipo='funcionario' AND empresa_id IS NOT NULL AND vinculo_em IS NULL")
        print('Banco atualizado para a versão 8 (salário, hora extra e desconto; contas e registros mantidos).')
        print('  → ninguém tem salário definido ainda: a empresa informa em Salários. Descontos nascem desligados.')
    bd.execute(f'PRAGMA user_version={VERSAO_BANCO}')
    bd.commit()
    bd.close()


def garantir_admin(bd):
    """Cria o administrador inicial SOMENTE se não existir nenhum. Sem senha fixa: usa TIMETRACK_ADMIN_SENHA ou gera uma aleatória."""
    if bd.execute("SELECT 1 FROM usuarios WHERE tipo='admin'").fetchone():
        return
    email = valida_email(cfg('ADMIN_EMAIL', ADMIN_EMAIL_PADRAO))
    if bd.execute('SELECT 1 FROM usuarios WHERE email=?', (email,)).fetchone():
        sys.exit(f'O e-mail do administrador ({email}) já pertence a outra conta. Defina TIMETRACK_ADMIN_EMAIL com outro e-mail.')
    senha, gerada = cfg('ADMIN_SENHA'), False
    if not senha:
        senha, gerada = secrets.token_urlsafe(12), True
    else:
        try:
            valida_senha(senha)
        except Erro as e:
            sys.exit(f'TIMETRACK_ADMIN_SENHA recusada: {e.msg}')
    h, sal = hash_senha(senha)
    bd.execute("INSERT INTO usuarios (tipo,nome,email,senha_hash,senha_sal,senha_iter,trocar_senha,criado_em) VALUES ('admin',?,?,?,?,?,1,?)",
               (ADMIN_NOME, email, h, sal, ITER_SENHA, agora_ms()))
    linhas = ['CONTA DE ADMINISTRADOR CRIADA', f'  e-mail: {email}',
              f'  senha : {senha}   (gerada agora; só aparece desta vez)' if gerada else '  senha : a definida em TIMETRACK_ADMIN_SENHA',
              'No primeiro acesso o sistema vai exigir que você troque a senha.']
    print('\n' + '=' * 66 + '\n ' + '\n '.join(linhas) + '\n' + '=' * 66 + '\n')


def iniciar_banco(zerar=False):
    if zerar:
        if os.path.exists(BANCO):
            print('Cópia do banco guardada antes de zerar:', guardar_banco_antigo())
        print('Todas as contas e registros foram apagados.')
    elif os.path.exists(BANCO):
        tmp = sqlite3.connect(BANCO)
        versao = tmp.execute('PRAGMA user_version').fetchone()[0]
        tmp.close()
        if versao == 0:
            # banco das primeiras versões (sem número de versão): o esquema é incompatível. Em vez de apagar, guarda uma cópia.
            print('Banco antigo (sem versão) encontrado. Uma cópia foi guardada em:', guardar_banco_antigo())
            print('Um banco novo foi criado; as contas antigas NÃO foram migradas.')
        elif versao > VERSAO_BANCO:
            sys.exit(f'O banco {BANCO} é de uma versão mais nova do TimeTrack. Atualize o programa ou apague o arquivo.')
        elif versao < VERSAO_BANCO:
            print('Backup antes de atualizar o banco:', fazer_backup(f'antes-v{VERSAO_BANCO}'))
            migrar_banco(versao)
    bd = abrir_banco()
    bd.execute('PRAGMA journal_mode=WAL')          # leituras não bloqueiam gravações: bem melhor com vários funcionários batendo ponto
    bd.execute('PRAGMA synchronous=NORMAL')
    bd.executescript(ESQUEMA)
    bd.execute(f'PRAGMA user_version={int(VERSAO_BANCO)}')
    garantir_admin(bd)
    bd.commit()
    bd.close()
    for sufixo in ('', '-wal', '-shm'):
        if os.path.exists(BANCO + sufixo):
            restringir(BANCO + sufixo)


# ====================================================================== verificação de e-mail (código de 6 dígitos)
def config_email():
    return configuracao()


def enviar_codigo_por_email(destino, codigo, finalidade='cadastro'):
    """Envia o código por SMTP. Devolve True se enviou; False se o e-mail ainda não foi configurado (modo teste: o código
    aparece no terminal do servidor, nunca na resposta da API). Se o envio falhar, levanta Erro 502."""
    cfg = config_email()
    servidor = cfg.get('SMTP_SERVIDOR')
    if not servidor:
        print(f'\n[MODO TESTE] O envio de e-mail ainda não está configurado.\n'
              f'             Código de {"redefinição de senha" if finalidade == "senha" else "verificação"} de {destino}: {codigo}\n'
              f'             Para enviar de verdade, preencha o arquivo config_email.env (veja o LEIA-ME).\n')
        return False
    usuario, senha = cfg.get('SMTP_USUARIO', ''), cfg.get('SMTP_SENHA', '')
    if 'gmail' in servidor.lower():
        senha = senha.replace(' ', '')                      # o Google mostra a senha de app com espaços; sem eles também funciona
    remetente = cfg.get('SMTP_REMETENTE') or usuario
    seguranca = (cfg.get('SMTP_SEGURANCA') or 'starttls').lower()
    if not remetente:
        print('Envio de e-mail: faltou SMTP_USUARIO ou SMTP_REMETENTE em config_email.env.')
        raise Erro(502, 'O envio de e-mail está mal configurado no servidor. Avise o administrador.')
    try:
        porta = int(cfg.get('SMTP_PORTA') or (465 if seguranca == 'ssl' else 587))
    except ValueError:
        raise Erro(502, 'O envio de e-mail está mal configurado no servidor. Avise o administrador.')
    validade = CODIGO_EMAIL_VALIDADE_MS // 60000
    msg = EmailMessage()
    redefinir = finalidade == 'senha'
    msg['Subject'] = f'Código para redefinir sua senha do TimeTrack: {codigo}' if redefinir else f'Seu código do TimeTrack: {codigo}'
    msg['From'] = formataddr(('TimeTrack', remetente))
    msg['To'] = destino
    if redefinir:
        msg.set_content(f'Olá!\n\nSeu código para redefinir a senha do TimeTrack é: {codigo}\n\n'
                        f'Ele vale por {validade} minutos. Digite-o na tela “Esqueci minha senha” junto com a senha nova.\n\n'
                        'Se você não pediu isso, ignore esta mensagem: a sua senha continua a mesma. Se isso se repetir, avise o suporte.\n')
        instrucao, rodape = 'Use este código para redefinir a sua senha:', f'O código vale por {validade} minutos. Se você não pediu, ignore esta mensagem: a sua senha continua a mesma.'
    else:
        msg.set_content(f'Olá!\n\nSeu código de verificação do TimeTrack é: {codigo}\n\n'
                        f'Ele vale por {validade} minutos. Digite-o na tela de cadastro para confirmar o seu e-mail.\n\n'
                        'Se você não pediu este código, pode ignorar esta mensagem: nenhuma conta será criada.\n')
        instrucao, rodape = 'Use este código para confirmar o seu e-mail:', f'O código vale por {validade} minutos. Se você não pediu, ignore esta mensagem: nenhuma conta será criada.'
    msg.add_alternative(f"""<!doctype html><html lang="pt-BR"><body style="margin:0;padding:24px;background:#f3f6f4;font-family:Arial,Helvetica,sans-serif;color:#17211b">
<div style="max-width:420px;margin:0 auto;background:#ffffff;border-radius:14px;padding:28px;border:1px solid #dfe7e2">
<h2 style="margin:0 0 6px;font-size:20px">Time<span style="color:#0b8a4a">Track</span></h2>
<p style="margin:0 0 18px;color:#52625a">{instrucao}</p>
<p style="margin:0 0 18px;text-align:center;font-size:34px;letter-spacing:10px;font-weight:700;color:#0b8a4a">{codigo}</p>
<p style="margin:0;font-size:13px;color:#52625a">{rodape}</p>
</div></body></html>""", subtype='html')
    try:
        contexto = ssl.create_default_context()
        conexao = smtplib.SMTP_SSL(servidor, porta, timeout=20, context=contexto) if seguranca == 'ssl' else smtplib.SMTP(servidor, porta, timeout=20)
        with conexao:
            conexao.ehlo()
            if seguranca == 'starttls':
                conexao.starttls(context=contexto)
                conexao.ehlo()
            if usuario:
                conexao.login(usuario, senha)
            conexao.send_message(msg)
    except smtplib.SMTPAuthenticationError:
        print(f'Envio de e-mail: o servidor {servidor} recusou o usuário/senha de config_email.env.')
        raise Erro(502, 'Não foi possível enviar o e-mail agora (o envio está mal configurado no servidor). Avise o administrador.')
    except smtplib.SMTPRecipientsRefused:
        raise Erro(400, 'Esse endereço de e-mail não foi aceito. Confira se digitou certo.')
    except (smtplib.SMTPException, OSError) as e:
        print(f'Envio de e-mail falhou ({type(e).__name__}): {e}')
        raise Erro(502, 'Não foi possível enviar o e-mail agora. Tente de novo em instantes.')
    return True


def hash_codigo(codigo, sal):
    return hmac.new(bytes.fromhex(sal), codigo.encode(), hashlib.sha256).hexdigest()


def exigir_email_verificado(bd, email, prova):
    """O cadastro só segue se este e-mail foi confirmado com o código (e com a prova entregue ao navegador) há menos de 30 min."""
    r = bd.execute('SELECT verificado_em, prova_hash FROM codigos_email WHERE email=?', (email,)).fetchone()
    ok = bool(r and r['verificado_em'] and r['prova_hash'] and isinstance(prova, str) and prova
              and hmac.compare_digest(hash_token(prova), r['prova_hash'])
              and agora_ms() - r['verificado_em'] <= PROVA_EMAIL_VALIDADE_MS)
    if not ok:
        raise Erro(400, 'Confirme o seu e-mail com o código de 6 dígitos antes de criar a conta.', codigo='EMAIL_NAO_VERIFICADO')


# ====================================================================== roteamento
class Contexto:
    def __init__(self, bd, corpo, q, ip, agente=''):
        self.bd, self.corpo, self.q, self.ip, self.usuario, self.token = bd, corpo, q, ip, None, None
        self.agente = agente[:200]
        self.sessao_nova = None              # token de uma sessão recém-criada: o servidor entrega em cookie HttpOnly (nunca no corpo)
        self.limpar_cookie = False
        self.empresa_afetada = None          # preenchido pelas rotas quando a mudança é de OUTRA empresa que não a do usuário logado


# ---------------------------------------------------------------------- tempo real (Server-Sent Events)
# Cada navegador logado mantém uma conexão aberta em /api/eventos. Quando alguém bate o ponto, edita a equipe, etc., o servidor
# avisa os interessados (a mesma empresa e os administradores) e a tela se atualiza sozinha, sem recarregar nem esperar o relógio.
ASSINANTES, TRAVA_ASSINANTES = [], threading.Lock()


def publicar(empresa_id=None):
    """Avisa as telas abertas de que algo mudou. empresa_id=None avisa todo mundo (ação do administrador)."""
    msg = 'event: mudanca\ndata: {"t": %d}\n\n' % agora_ms()
    with TRAVA_ASSINANTES:
        for a in ASSINANTES:
            if empresa_id is None or a['tipo'] == 'admin' or a['empresa_id'] == empresa_id:
                try:
                    a['fila'].put_nowait(msg)
                except queue.Full:
                    pass                                   # cliente travado: perde um aviso, na próxima reconsulta se atualiza


ROTAS = []


def rota(metodo, padrao):
    rx = re.compile('^' + re.sub(r'<(\w+)>', r'(?P<\1>\\d+)', padrao) + '$')

    def deco(f):
        ROTAS.append((metodo, rx, f))
        return f
    return deco


def exigir(c, *papeis):
    if not c.usuario:
        raise Erro(401, 'Faça login para continuar.')
    if papeis and c.usuario['tipo'] not in papeis:
        raise Erro(403, 'Você não tem permissão para isso.')
    return c.usuario


def empresa_alvo(c):
    """Empresa sobre a qual a ação vale: a própria empresa, ou a escolhida pelo administrador."""
    u = exigir(c, 'empresa', 'admin')
    if u['tipo'] == 'empresa':
        return u['id']
    e = c.bd.execute("SELECT id FROM usuarios WHERE id=? AND tipo='empresa'", (inteiro_ou_none(c.q.get('empresa_id') or c.corpo.get('empresa_id')),)).fetchone()
    if not e:
        raise Erro(400, 'Escolha uma empresa.')
    return e['id']


def funcionario_da_empresa(c, fid, eid):
    f = c.bd.execute("SELECT * FROM usuarios WHERE id=? AND tipo='funcionario' AND empresa_id=?", (fid, eid)).fetchone()
    if not f:
        raise Erro(404, 'Funcionário não encontrado nesta empresa.')
    return f


# ---------------------------------------------------------------------- autenticação
def email_configurado():
    return bool(cfg('SMTP_SERVIDOR'))


def verificar_email_no_cadastro():
    """Liga/desliga o código de 6 dígitos no cadastro. Desligado por padrão (modo de testes): VERIFICAR_EMAIL_CADASTRO=sim liga de novo."""
    return str(cfg('VERIFICAR_EMAIL_CADASTRO', 'nao')).strip().lower() in ('sim', 's', '1', 'true', 'ligado')


def emitir_codigo_email(bd, email, finalidade='cadastro', segundo_plano=False):
    """Gera um código de 6 dígitos para o e-mail, guarda só o hash e envia. Respeita 60 s entre envios (Erro 429 com `espera`).
    segundo_plano=True envia por uma thread (o pedido não demora mais quando o e-mail existe do que quando não existe)."""
    agora = agora_ms()
    ant = bd.execute('SELECT enviado_em FROM codigos_email WHERE email=?', (email,)).fetchone()
    if ant and agora - ant['enviado_em'] < CODIGO_EMAIL_REENVIO_S * 1000:
        falta = math.ceil((CODIGO_EMAIL_REENVIO_S * 1000 - (agora - ant['enviado_em'])) / 1000)
        raise Erro(429, f'Aguarde {falta} s para pedir outro código.', espera=falta)
    codigo = f'{secrets.randbelow(10 ** CODIGO_EMAIL_DIGITOS):0{CODIGO_EMAIL_DIGITOS}d}'
    enviado = True
    if not segundo_plano:
        enviado = enviar_codigo_por_email(email, codigo, finalidade)   # envia ANTES de gravar: o SMTP é lento e não deve segurar o banco
    sal = secrets.token_hex(8)
    bd.execute('DELETE FROM codigos_email WHERE enviado_em < ?', (agora - 3600 * 1000,))
    bd.execute('INSERT OR REPLACE INTO codigos_email (email, codigo_hash, sal, expira_em, enviado_em, tentativas, verificado_em, prova_hash) VALUES (?,?,?,?,?,0,NULL,NULL)',
               (email, hash_codigo(codigo, sal), sal, agora + CODIGO_EMAIL_VALIDADE_MS, agora))
    if segundo_plano:
        def enviar():
            try:
                enviar_codigo_por_email(email, codigo, finalidade)
            except Exception as e:
                print(f'Envio do código falhou ({type(e).__name__}): {getattr(e, "msg", e)}')
        threading.Thread(target=enviar, daemon=True).start()
        enviado = email_configurado()
    return enviado


@rota('POST', '/api/cadastro/codigo')
def cadastro_enviar_codigo(c):
    """Passo 1 do cadastro: manda um código de 6 dígitos para o e-mail."""
    bd = c.bd
    email = valida_email(c.corpo.get('email'))
    limitar('ce:' + email, 5, 600)
    limitar('ci:' + c.ip, 20, 600)
    if bd.execute('SELECT 1 FROM usuarios WHERE email=?', (email,)).fetchone():
        raise Erro(409, 'Este e-mail já está cadastrado.')
    enviado = emitir_codigo_email(bd, email)
    return {'ok': True, 'modo_teste': not enviado, 'validade_min': CODIGO_EMAIL_VALIDADE_MS // 60000, 'reenvio_s': CODIGO_EMAIL_REENVIO_S}


@rota('POST', '/api/senha/codigo')
def senha_enviar_codigo(c):
    """Esqueci minha senha, passo 1: manda o código por e-mail. A resposta é SEMPRE a mesma, exista a conta ou não
    (assim ninguém descobre quais e-mails estão cadastrados)."""
    bd = c.bd
    email = valida_email(c.corpo.get('email'))
    limitar('se:' + email, 5, 600)
    limitar('si:' + c.ip, 20, 600)
    resposta = {'ok': True, 'modo_teste': not email_configurado(), 'validade_min': CODIGO_EMAIL_VALIDADE_MS // 60000, 'reenvio_s': CODIGO_EMAIL_REENVIO_S}
    if bd.execute('SELECT 1 FROM usuarios WHERE email=? AND ativo=1', (email,)).fetchone():
        try:
            emitir_codigo_email(bd, email, 'senha', segundo_plano=True)
        except Erro as e:
            if not e.extra.get('espera'):
                raise                                      # pediu de novo cedo demais: o código anterior segue valendo; não avisa nada
    return resposta


@rota('POST', '/api/senha/redefinir')
def senha_redefinir(c):
    """Esqueci minha senha, passo 2: confere o código e grava a senha nova. Derruba todas as sessões abertas da conta."""
    bd, b = c.bd, c.corpo
    email = valida_email(b.get('email'))
    limitar('rs:' + c.ip, 30, 600)
    limitar('rse:' + email, 15, 600)
    codigo = re.sub(r'\D', '', str(b.get('codigo') or ''))
    if len(codigo) != CODIGO_EMAIL_DIGITOS:
        raise Erro(400, f'Digite os {CODIGO_EMAIL_DIGITOS} números do código.')
    nova = valida_senha(b.get('nova'))                     # senha fraca é recusada ANTES de gastar uma tentativa do código
    if nova.lower() == email:
        raise Erro(400, 'A senha não pode ser igual ao e-mail.')
    invalido = Erro(400, 'Código incorreto ou expirado. Confira o e-mail ou peça um novo código.', codigo='CODIGO_INVALIDO')
    u = bd.execute('SELECT id FROM usuarios WHERE email=? AND ativo=1', (email,)).fetchone()
    r = bd.execute('SELECT * FROM codigos_email WHERE email=?', (email,)).fetchone()
    if not u or not r or r['verificado_em'] is not None or agora_ms() > r['expira_em']:
        raise invalido                                     # mesma resposta para conta inexistente, sem código ou código vencido
    cur = bd.execute('UPDATE codigos_email SET tentativas=tentativas+1 WHERE email=? AND tentativas<? AND verificado_em IS NULL', (email, CODIGO_EMAIL_MAX_TENTATIVAS))
    bd.commit()                                            # a tentativa precisa valer mesmo que o erro abaixo desfaça a transação
    if cur.rowcount == 0:
        raise Erro(429, 'Muitas tentativas erradas. Peça um novo código.', codigo='TENTATIVAS')
    if not hmac.compare_digest(hash_codigo(codigo, r['sal']), r['codigo_hash']):
        restam = CODIGO_EMAIL_MAX_TENTATIVAS - (r['tentativas'] + 1)
        if restam <= 0:
            raise Erro(429, 'Código incorreto. As tentativas acabaram: peça um novo código.', codigo='TENTATIVAS')
        raise Erro(400, f"Código incorreto. {'Resta 1 tentativa' if restam == 1 else f'Restam {restam} tentativas'}.", codigo='INCORRETO', restam=restam)
    gravar_senha(bd, u['id'], nova, trocar=False)
    bd.execute('DELETE FROM sessoes WHERE usuario_id=?', (u['id'],))                # quem tinha a senha antiga (ou o aparelho roubado) sai
    bd.execute('DELETE FROM codigos_email WHERE email=?', (email,))
    return {'ok': True}


@rota('POST', '/api/cadastro/verificar')
def cadastro_verificar_codigo(c):
    """Passo 2 do cadastro: confere o código digitado. Se estiver certo, devolve uma prova que o cadastro exige."""
    bd = c.bd
    email = valida_email(c.corpo.get('email'))
    limitar('vi:' + c.ip, 40, 600)
    codigo = re.sub(r'\D', '', str(c.corpo.get('codigo') or ''))
    if len(codigo) != CODIGO_EMAIL_DIGITOS:
        raise Erro(400, f'Digite os {CODIGO_EMAIL_DIGITOS} números do código.')
    r = bd.execute('SELECT * FROM codigos_email WHERE email=?', (email,)).fetchone()
    if not r:
        raise Erro(400, 'Peça um código para este e-mail primeiro.', codigo='SEM_CODIGO')
    if r['verificado_em'] is not None:
        raise Erro(400, 'Este código já foi usado. Peça um novo.', codigo='USADO')
    if agora_ms() > r['expira_em']:
        raise Erro(400, 'Este código expirou. Peça um novo.', codigo='EXPIRADO')
    # conta a tentativa ANTES de comparar (de forma atômica) e grava na hora: o erro abaixo desfaria a transação
    cur = bd.execute('UPDATE codigos_email SET tentativas=tentativas+1 WHERE email=? AND tentativas<? AND verificado_em IS NULL',
                     (email, CODIGO_EMAIL_MAX_TENTATIVAS))
    bd.commit()
    if cur.rowcount == 0:
        raise Erro(429, 'Muitas tentativas erradas. Peça um novo código.', codigo='TENTATIVAS')
    if not hmac.compare_digest(hash_codigo(codigo, r['sal']), r['codigo_hash']):
        restam = CODIGO_EMAIL_MAX_TENTATIVAS - (r['tentativas'] + 1)
        if restam <= 0:
            raise Erro(429, 'Código incorreto. As tentativas acabaram: peça um novo código.', codigo='TENTATIVAS')
        raise Erro(400, f"Código incorreto. {'Resta 1 tentativa' if restam == 1 else f'Restam {restam} tentativas'}.", codigo='INCORRETO', restam=restam)
    prova = secrets.token_urlsafe(24)
    bd.execute('UPDATE codigos_email SET verificado_em=?, prova_hash=? WHERE email=?', (agora_ms(), hash_token(prova), email))
    return {'ok': True, 'prova': prova}


@rota('POST', '/api/cadastro')
def cadastro(c):
    b, bd = c.corpo, c.bd
    limitar('cc:' + c.ip, 20, 600)                     # inclusive contra quem tenta adivinhar o código de uma empresa
    tipo = b.get('tipo')
    if tipo not in ('empresa', 'funcionario'):
        raise Erro(400, 'Escolha o tipo de conta: empresa ou funcionário.')
    if b.get('aceite') is not True:
        raise Erro(400, 'Para criar a conta é preciso aceitar a Política de Privacidade e os Termos de Uso.', codigo='ACEITE')
    if tipo == 'funcionario' and b.get('aceite_biometrico') is not True:
        raise Erro(400, 'Para bater o ponto por rosto e localização é preciso o seu consentimento específico.', codigo='ACEITE')
    nome = texto(b.get('nome'), 'o nome da empresa' if tipo == 'empresa' else 'o seu nome')
    email, senha = valida_email(b.get('email')), valida_senha(b.get('senha'))
    if bd.execute('SELECT 1 FROM usuarios WHERE email=?', (email,)).fetchone():
        raise Erro(409, 'Este e-mail já está cadastrado.')
    if verificar_email_no_cadastro():
        exigir_email_verificado(bd, email, b.get('prova_email'))     # só cria a conta se o código de 6 dígitos foi confirmado
    empresa_id = local_id = codigo = rostos = vinculo = None
    carga = CARGA_PADRAO_MIN
    if tipo == 'funcionario':
        vinculo = agora_ms()
        cod = re.sub(r'[^A-Za-z0-9]', '', str(b.get('codigo_empresa') or '')).upper()
        emp = bd.execute("SELECT id, carga_min FROM usuarios WHERE codigo=? AND tipo='empresa' AND ativo=1", (cod,)).fetchone() if cod else None
        if not emp:
            raise Erro(400, 'Código da empresa inválido. Peça o código para a sua empresa.')
        empresa_id, local_id, carga = emp['id'], primeiro_local(bd, emp['id']), emp['carga_min']
        c.empresa_afetada = empresa_id
        descr = valida_rostos(b.get('rostos'))
        exigir_rosto_livre(bd, descr)                      # o mesmo rosto não pode ter duas contas
        rostos = json.dumps(descr)
    else:
        codigo = novo_codigo(bd)
    h, sal = hash_senha(senha)
    agora = agora_ms()
    cur = bd.execute('INSERT INTO usuarios (tipo,nome,email,senha_hash,senha_sal,senha_iter,empresa_id,local_id,codigo,rostos,carga_min,criado_em,aceite_em,aceite_versao,aceite_biometrico,vinculo_em)'
                     ' VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                     (tipo, nome, email, h, sal, ITER_SENHA, empresa_id, local_id, codigo, rostos, carga, agora, agora, VERSAO_POLITICA, 1 if tipo == 'funcionario' else 0, vinculo))
    bd.execute('DELETE FROM codigos_email WHERE email=?', (email,))       # código usado: não serve mais
    c.sessao_nova = criar_sessao(bd, cur.lastrowid)
    return {'ok': True}


@rota('POST', '/api/login')
def login(c):
    email = str(c.corpo.get('email') or '').strip().lower()
    limitar('e:' + email)
    limitar('i:' + c.ip, 30)
    u = c.bd.execute('SELECT * FROM usuarios WHERE email=?', (email,)).fetchone()
    senha = str(c.corpo.get('senha') or '')[:200]
    if not u:
        hash_senha(senha, '00' * 16)                   # gasta o mesmo tempo: não revela se o e-mail existe
        raise Erro(401, 'E-mail ou senha inválidos.')
    if not senha_do_usuario_confere(senha, u):
        raise Erro(401, 'E-mail ou senha inválidos.')
    if not u['ativo']:
        raise Erro(403, 'Esta conta está desativada. Fale com o administrador.')
    if u['senha_iter'] < ITER_SENHA:                   # senha guardada com o hash antigo: atualiza agora que ela foi digitada
        gravar_senha(c.bd, u['id'], senha, trocar=bool(u['trocar_senha']))
    c.sessao_nova = criar_sessao(c.bd, u['id'])
    return {'ok': True}


def login_facial_ativo():
    """Entrar só com o rosto fica DESLIGADO em produção: quem tiver uma foto de alguém consegue gerar o descritor facial e entrar na conta."""
    return cfg('LOGIN_FACIAL', '0' if PRODUCAO else '1').lower() in ('1', 'sim', 'true', 'on')


@rota('POST', '/api/login-facial')
def login_facial(c):
    if not login_facial_ativo():
        raise Erro(403, 'A entrada só com o rosto está desativada. Entre com e-mail e senha.')
    limitar('f:' + c.ip, 12)
    d = valida_descritor(c.corpo.get('descritor'))
    candidatos = []
    for u in c.bd.execute("SELECT * FROM usuarios WHERE ativo=1 AND rostos IS NOT NULL"):
        candidatos.append((distancia_modelo(d, json.loads(u['rostos'])), u))
    candidatos.sort(key=lambda t: t[0])
    if not candidatos or candidatos[0][0] > LIMIAR_PONTO:
        raise Erro(401, 'Rosto não reconhecido. Entre com e-mail e senha ou tente de novo com boa iluminação.')
    if len(candidatos) > 1 and candidatos[1][0] - candidatos[0][0] < MARGEM_ROSTO:
        raise Erro(401, 'Não consegui identificar com segurança. Tente de novo com boa iluminação.')
    c.sessao_nova = criar_sessao(c.bd, candidatos[0][1]['id'])
    return {'ok': True}


@rota('POST', '/api/logout')
def logout(c):
    if c.token:
        c.bd.execute('DELETE FROM sessoes WHERE token=?', (hash_token(c.token),))
    c.limpar_cookie = True
    return {'ok': True}


@rota('GET', '/api/eu')
def eu(c):
    u = exigir(c)
    bd, empresa, local = c.bd, None, None
    if u['tipo'] == 'empresa':
        empresa = {'id': u['id'], 'nome': u['nome'], 'codigo': u['codigo'], 'carga_min': u['carga_min'], **dados_pagamento(u)}
    elif u['tipo'] == 'funcionario' and u['empresa_id']:
        e = bd.execute('SELECT id, nome, pagamento FROM usuarios WHERE id=?', (u['empresa_id'],)).fetchone()
        empresa = {'id': e['id'], 'nome': e['nome'], **dados_pagamento(e)} if e else None
        if u['local_id']:
            l = bd.execute('SELECT * FROM locais WHERE id=?', (u['local_id'],)).fetchone()
            local = local_json(l) if l else None
    proximo, desde = estado_ponto(bd, u['id']) if u['tipo'] == 'funcionario' else (None, None)
    return {'usuario': publico(u), 'empresa': empresa, 'local': local, 'proximo_tipo': proximo, 'aberto_desde': desde, 'politica_versao': VERSAO_POLITICA}


@rota('GET', '/api/publico')
def info_publica(c):
    """Dados que as telas públicas precisam (política de privacidade, botões disponíveis). Nada sensível."""
    return {'politica_versao': VERSAO_POLITICA, 'operador': cfg('OPERADOR_NOME'), 'contato': cfg('CONTATO_PRIVACIDADE'),
            'retencao_anos': RETENCAO_ANOS, 'login_facial': login_facial_ativo(), 'verificar_email': verificar_email_no_cadastro()}


@rota('POST', '/api/senha')
def trocar_senha(c):
    u, bd, b = exigir(c), c.bd, c.corpo
    limitar('pw:' + str(u['id']), 6, 600)
    if not senha_do_usuario_confere(str(b.get('atual') or '')[:200], u):
        raise Erro(400, 'A senha atual está incorreta.')
    nova = valida_senha(b.get('nova'))
    if nova == str(b.get('atual')):
        raise Erro(400, 'A senha nova precisa ser diferente da atual.')
    if nova.lower() == u['email'].lower():
        raise Erro(400, 'A senha não pode ser igual ao e-mail.')
    gravar_senha(bd, u['id'], nova, trocar=False)
    bd.execute('DELETE FROM sessoes WHERE usuario_id=? AND token<>?', (u['id'], hash_token(c.token)))     # derruba as outras sessões
    return {'ok': True}


@rota('POST', '/api/conta/aceite')
def conta_aceite(c):
    u, bd, b = exigir(c), c.bd, c.corpo
    if b.get('aceite') is not True or (u['tipo'] == 'funcionario' and b.get('aceite_biometrico') is not True):
        raise Erro(400, 'Sem o aceite não é possível usar o TimeTrack.', codigo='ACEITE')
    bd.execute('UPDATE usuarios SET aceite_em=?, aceite_versao=?, aceite_biometrico=? WHERE id=?',
               (agora_ms(), VERSAO_POLITICA, 1 if u['tipo'] == 'funcionario' else 0, u['id']))
    return {'ok': True}


@rota('GET', '/api/conta/dados')
def conta_dados(c):
    """Direito de acesso (LGPD art. 18): tudo o que o sistema guarda sobre a pessoa, em JSON."""
    u, bd = exigir(c), c.bd
    d = {'gerado_em': agora_ms(), 'conta': {k: u[k] for k in ('id', 'tipo', 'nome', 'email', 'criado_em', 'aceite_em', 'aceite_versao')}}
    d['conta']['consentimento_rosto_e_localizacao'] = bool(u['aceite_biometrico'])
    if u['tipo'] == 'funcionario':
        e = bd.execute('SELECT nome FROM usuarios WHERE id=?', (u['empresa_id'],)).fetchone() if u['empresa_id'] else None
        d['empresa'] = e['nome'] if e else None
        n = len(json.loads(u['rostos'])) if u['rostos'] else 0
        d['rosto'] = {'cadastrado': n > 0, 'capturas_guardadas': n,
                      'observacao': 'Guardamos apenas vetores numéricos calculados a partir do rosto (não fotos nem vídeos).'}
        d['salario_base'] = salario_reais(u)
        d['vinculo_em'] = u['vinculo_em']
        d['registros_de_ponto'] = [dict(r) for r in bd.execute(
            'SELECT tipo, data, local_nome, lat, lng, distancia, manual, metodo FROM registros WHERE funcionario_id=? ORDER BY data', (u['id'],))]
    elif u['tipo'] == 'empresa':
        d['codigo_da_empresa'] = u['codigo']
        d['regras_de_pagamento'] = politica_da_empresa(u)
        d['locais'] = [local_json(l) for l in bd.execute('SELECT * FROM locais WHERE empresa_id=? ORDER BY id', (u['id'],))]
        d['total_de_funcionarios'] = bd.execute('SELECT COUNT(*) FROM usuarios WHERE empresa_id=? AND removido_em IS NULL', (u['id'],)).fetchone()[0]
    return d


@rota('DELETE', '/api/conta/rosto')
def conta_apagar_rosto(c):
    u = exigir(c, 'funcionario')
    c.bd.execute('UPDATE usuarios SET rostos=NULL WHERE id=?', (u['id'],))
    c.empresa_afetada = u['empresa_id']
    return {'ok': True}


@rota('POST', '/api/conta/excluir')
def conta_excluir(c):
    """Direito de eliminação. Funcionário: o rosto e os dados de contato são apagados e a conta é anonimizada; os pontos ficam
    com a empresa (ela é obrigada a guardá-los) até o fim do prazo de retenção. Empresa: só sem funcionários vinculados."""
    u, bd = exigir(c), c.bd
    limitar('ex:' + str(u['id']), 5, 600)
    if not senha_do_usuario_confere(str(c.corpo.get('senha') or '')[:200], u):
        raise Erro(400, 'Senha incorreta.')
    if u['tipo'] == 'admin':
        raise Erro(403, 'A conta de administrador é removida por outro administrador, em Usuários.')
    if u['tipo'] == 'empresa':
        if bd.execute('SELECT 1 FROM usuarios WHERE empresa_id=? AND removido_em IS NULL', (u['id'],)).fetchone():
            raise Erro(409, 'A empresa ainda tem funcionários vinculados. Remova-os da equipe antes de excluir a conta.')
        bd.execute('DELETE FROM usuarios WHERE id=?', (u['id'],))
    else:
        bd.execute('UPDATE usuarios SET nome=?, email=?, ativo=0, rostos=NULL, local_id=NULL, salario_centavos=NULL, aceite_biometrico=0, trocar_senha=0, removido_em=? WHERE id=?',
                   (f"Ex-funcionário {u['id']}", f"removido-{u['id']}@excluido.invalido", agora_ms(), u['id']))
        gravar_senha(bd, u['id'], secrets.token_urlsafe(24))
        c.empresa_afetada = u['empresa_id']
    bd.execute('DELETE FROM sessoes WHERE usuario_id=?', (u['id'],))
    c.limpar_cookie = True
    return {'ok': True}


_cache_geo = {}


@rota('GET', '/api/geocodificar')
def geocodificar(c):
    """Busca de endereço (OpenStreetMap/Nominatim) feita pelo servidor: identifica o TimeTrack como a política do serviço exige,
    guarda respostas em cache e mantém o navegador falando só com o próprio site."""
    u = exigir(c, 'empresa', 'admin')
    consulta = texto(c.q.get('q'), 'o endereço', 200)
    limitar('g:' + str(u['id']), 20, 60)
    chave = consulta.lower()
    if chave in _cache_geo:
        return _cache_geo[chave]
    req = Request('https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=pt-BR&q=' + quote(consulta),
                  headers={'User-Agent': 'TimeTrack/1.0 (' + (cfg('CONTATO_PRIVACIDADE') or 'sem-contato') + ')'})
    try:
        with urlopen(req, timeout=8) as r:
            achados = json.loads(r.read(200_000).decode('utf-8'))
    except Exception:
        raise Erro(502, 'Busca de endereço indisponível agora.')
    if not achados:
        raise Erro(404, 'Endereço não encontrado. Tente incluir cidade e estado.')
    res = {'lat': float(achados[0]['lat']), 'lng': float(achados[0]['lon']), 'nome': achados[0]['display_name']}
    if len(_cache_geo) > 500:
        _cache_geo.clear()
    _cache_geo[chave] = res
    return res


@rota('POST', '/api/vincular')
def vincular(c):
    u = exigir(c, 'funcionario')
    limitar('cv:' + str(u['id']), 10, 600)
    cod = re.sub(r'[^A-Za-z0-9]', '', str(c.corpo.get('codigo') or '')).upper()
    emp = c.bd.execute("SELECT id, carga_min FROM usuarios WHERE codigo=? AND tipo='empresa' AND ativo=1", (cod,)).fetchone() if cod else None
    if not emp:
        raise Erro(400, 'Código da empresa inválido.')
    c.bd.execute('UPDATE usuarios SET empresa_id=?, local_id=?, carga_min=?, vinculo_em=?, salario_centavos=NULL WHERE id=?', (emp['id'], primeiro_local(c.bd, emp['id']), emp['carga_min'], agora_ms(), u['id']))
    c.empresa_afetada = emp['id']
    return {'ok': True}


@rota('POST', '/api/rosto')
def salvar_rosto(c):
    u = exigir(c, 'funcionario')
    descr = valida_rostos(c.corpo.get('rostos'))
    exigir_rosto_livre(c.bd, descr, u['id'])
    if u['rostos']:
        # A conta já tem um rosto: "atualizar" só vale para a MESMA pessoa. Sem isso, quem soubesse a senha trocaria o rosto da conta pelo seu.
        # (Se a aparência mudou muito, a empresa apaga o rosto antigo em Equipe e a pessoa cadastra de novo.)
        limitar_rapido('rf:' + str(u['id']), *TENTATIVAS_ROSTO)
        if distancia_modelo(captura_de_frente(descr[:CAPTURAS_CADASTRO]), json.loads(u['rostos'])) > LIMIAR_ATUALIZAR:
            raise Erro(403, 'Este rosto não confere com o que já está cadastrado nesta conta. Só dá para atualizar o seu próprio rosto. '
                            'Se a sua aparência mudou muito, peça para a empresa apagar o rosto antigo e cadastre de novo.', codigo='ROSTO_DIFERENTE')
    c.bd.execute('UPDATE usuarios SET rostos=? WHERE id=?', (json.dumps(descr), u['id']))
    return {'ok': True}


@rota('GET', '/api/saude')
def saude(c):
    """Para monitoramento (UptimeRobot etc.): confere se o banco responde de verdade. Não revela nada sensível."""
    try:
        c.bd.execute('SELECT 1 FROM usuarios LIMIT 1').fetchone()
    except sqlite3.Error:
        raise Erro(503, 'Banco de dados indisponível.')
    return {'ok': True, 'versao': VERSAO_BANCO, 'no_ar_ha_s': int(time.time() - INICIO)}


# ---------------------------------------------------------------------- empresa: equipe e locais
@rota('GET', '/api/funcionarios')
def listar_funcionarios(c):
    eid = empresa_alvo(c)
    linhas = c.bd.execute("SELECT * FROM usuarios WHERE tipo='funcionario' AND empresa_id=? AND removido_em IS NULL ORDER BY nome COLLATE NOCASE", (eid,)).fetchall()
    emp = c.bd.execute('SELECT id, nome, codigo, carga_min, pagamento FROM usuarios WHERE id=?', (eid,)).fetchone()
    return {'empresa': {'id': emp['id'], 'nome': emp['nome'], 'codigo': emp['codigo'], 'carga_min': emp['carga_min'], **dados_pagamento(emp)}, 'funcionarios': [publico(f) for f in linhas]}


@rota('PUT', '/api/funcionarios/<id>')
def atualizar_funcionario(c, id):
    """A empresa escolhe o local, pode suspender/reativar o funcionário e apagar o rosto dele (para recadastrar)."""
    eid, b, fid = empresa_alvo(c), c.corpo, int(id)
    funcionario_da_empresa(c, fid, eid)
    if 'local_id' in b:
        lid = inteiro_ou_none(b.get('local_id'))
        if lid and not c.bd.execute('SELECT 1 FROM locais WHERE id=? AND empresa_id=?', (lid, eid)).fetchone():
            raise Erro(400, 'Local inválido.')
        c.bd.execute('UPDATE usuarios SET local_id=? WHERE id=?', (lid, fid))
    if 'ativo' in b:
        ativo = 1 if b.get('ativo') else 0
        c.bd.execute('UPDATE usuarios SET ativo=? WHERE id=?', (ativo, fid))
        if not ativo:
            c.bd.execute('DELETE FROM sessoes WHERE usuario_id=?', (fid,))
    if 'carga_min' in b:
        c.bd.execute('UPDATE usuarios SET carga_min=? WHERE id=?', (valida_carga(b.get('carga_min')), fid))
    if 'salario_base' in b:
        c.bd.execute('UPDATE usuarios SET salario_centavos=? WHERE id=?', (valida_salario(b.get('salario_base')), fid))
    if b.get('apagar_rosto'):
        c.bd.execute('UPDATE usuarios SET rostos=NULL WHERE id=?', (fid,))
    c.empresa_afetada = eid
    return {'ok': True}


@rota('PUT', '/api/empresa/pagamento')
def definir_pagamento(c):
    """A empresa define como paga hora extra, se desconta horas não trabalhadas (e quanto), os dias de trabalho e as folgas.
    Pode mandar só parte dos campos. Os cálculos em si são feitos na tela, em tempo real, com estas regras."""
    eid = empresa_alvo(c)
    emp = c.bd.execute('SELECT pagamento FROM usuarios WHERE id=?', (eid,)).fetchone()
    nova = valida_politica(c.corpo, politica_da_empresa(emp))
    c.bd.execute('UPDATE usuarios SET pagamento=? WHERE id=?', (json.dumps(nova, ensure_ascii=False), eid))
    c.empresa_afetada = eid
    return {'ok': True, 'politica': nova, 'salario_minimo': SALARIO_MINIMO}


@rota('PUT', '/api/empresa/carga')
def definir_carga_padrao(c):
    """A empresa define a carga horária diária padrão (máx. 8 h) e, se quiser, aplica a todos os funcionários de uma vez."""
    eid = empresa_alvo(c)
    m = valida_carga(c.corpo.get('carga_min'))
    c.bd.execute('UPDATE usuarios SET carga_min=? WHERE id=?', (m, eid))
    n = 0
    if c.corpo.get('aplicar_todos'):
        n = c.bd.execute("UPDATE usuarios SET carga_min=? WHERE tipo='funcionario' AND empresa_id=?", (m, eid)).rowcount
    c.empresa_afetada = eid
    return {'ok': True, 'carga_min': m, 'atualizados': n}


@rota('DELETE', '/api/funcionarios/<id>')
def remover_funcionario(c, id):
    eid = empresa_alvo(c)
    funcionario_da_empresa(c, int(id), eid)
    # sai da empresa: sem vínculo, não há mais motivo para guardar o rosto dele (LGPD: finalidade encerrada)
    c.bd.execute('UPDATE usuarios SET empresa_id=NULL, local_id=NULL, rostos=NULL, salario_centavos=NULL, vinculo_em=NULL WHERE id=?', (int(id),))
    return {'ok': True}


@rota('POST', '/api/empresa/codigo')
def trocar_codigo(c):
    eid = empresa_alvo(c)
    cod = novo_codigo(c.bd)
    c.bd.execute('UPDATE usuarios SET codigo=? WHERE id=?', (cod, eid))
    return {'codigo': cod}


def dados_local(c):
    b = c.corpo
    return (texto(b.get('nome'), 'o nome do local', 80), texto(b.get('endereco'), 'o endereço', 200, False),
            numero(b.get('lat'), 'Latitude', -90, 90), numero(b.get('lng'), 'Longitude', -180, 180),
            int(numero(b.get('raio'), 'Raio', 20, 5000)))


@rota('GET', '/api/locais')
def listar_locais(c):
    eid = empresa_alvo(c)
    linhas = c.bd.execute('SELECT l.*, (SELECT COUNT(*) FROM usuarios u WHERE u.local_id=l.id) AS funcionarios FROM locais l WHERE empresa_id=? ORDER BY id', (eid,)).fetchall()
    return {'locais': [{**local_json(l), 'funcionarios': l['funcionarios']} for l in linhas]}


@rota('POST', '/api/locais')
def criar_local(c):
    eid = empresa_alvo(c)
    cur = c.bd.execute('INSERT INTO locais (empresa_id,nome,endereco,lat,lng,raio) VALUES (?,?,?,?,?,?)', (eid, *dados_local(c)))
    # o primeiro local da empresa passa a valer para quem ainda não tem local
    c.bd.execute("UPDATE usuarios SET local_id=? WHERE empresa_id=? AND tipo='funcionario' AND local_id IS NULL", (cur.lastrowid, eid))
    return {'id': cur.lastrowid}


@rota('PUT', '/api/locais/<id>')
def editar_local(c, id):
    eid = empresa_alvo(c)
    if not c.bd.execute('SELECT 1 FROM locais WHERE id=? AND empresa_id=?', (int(id), eid)).fetchone():
        raise Erro(404, 'Local não encontrado.')
    c.bd.execute('UPDATE locais SET nome=?, endereco=?, lat=?, lng=?, raio=? WHERE id=?', (*dados_local(c), int(id)))
    return {'ok': True}


@rota('DELETE', '/api/locais/<id>')
def apagar_local(c, id):
    eid = empresa_alvo(c)
    if not c.bd.execute('SELECT 1 FROM locais WHERE id=? AND empresa_id=?', (int(id), eid)).fetchone():
        raise Erro(404, 'Local não encontrado.')
    c.bd.execute('DELETE FROM locais WHERE id=?', (int(id),))   # funcionários ficam sem local (ON DELETE SET NULL)
    return {'ok': True}


# ---------------------------------------------------------------------- registros de ponto
@rota('GET', '/api/registros')
def listar_registros(c):
    u, q = exigir(c), c.q
    onde, par = [], []
    if u['tipo'] == 'funcionario':
        onde.append('r.funcionario_id=?'); par.append(u['id'])
    else:
        if u['tipo'] == 'empresa':
            onde.append('r.empresa_id=?'); par.append(u['id'])
        elif q.get('empresa_id'):
            onde.append('r.empresa_id=?'); par.append(int(q['empresa_id']))
        if q.get('funcionario_id'):
            onde.append('r.funcionario_id=?'); par.append(int(q['funcionario_id']))
    if q.get('de'):
        onde.append('r.data>=?'); par.append(int(q['de']))
    if q.get('ate'):
        onde.append('r.data<?'); par.append(int(q['ate']))
    ordem = 'DESC' if q.get('ordem') == 'desc' else 'ASC'
    limite = min(int(q.get('limite') or 5000), 20000)      # o painel de salários pede o mês inteiro da equipe
    sql = f"""SELECT r.*, f.nome AS funcionario_nome FROM registros r LEFT JOIN usuarios f ON f.id=r.funcionario_id
              {'WHERE ' + ' AND '.join(onde) if onde else ''} ORDER BY r.data {ordem}, r.id {ordem} LIMIT {limite}"""
    return {'registros': [reg_json(r) for r in c.bd.execute(sql, par)]}


@rota('POST', '/api/pontos')
def bater_ponto(c):
    u, bd, b = exigir(c, 'funcionario'), c.bd, c.corpo
    if not u['empresa_id']:
        raise Erro(400, 'Você ainda não está vinculado a uma empresa.')
    local = bd.execute('SELECT * FROM locais WHERE id=? AND empresa_id=?', (u['local_id'], u['empresa_id'])).fetchone() if u['local_id'] else None
    if not local:
        raise Erro(400, 'A sua empresa ainda não definiu o seu local de trabalho.')
    if not u['rostos']:
        raise Erro(400, 'Cadastre o seu rosto antes de bater o ponto.')
    lat, lng = numero(b.get('lat'), 'Latitude', -90, 90), numero(b.get('lng'), 'Longitude', -180, 180)
    prec_informada = numero(b.get('precisao') or 0, 'Precisão', 0, 100000)
    precisao = min(max(prec_informada, 0), PRECISAO_MAX)
    dist = round(distancia_m(lat, lng, local['lat'], local['lng']))
    if dist > local['raio'] + precisao:
        raise Erro(403, f"Você está a {dist} m de {local['nome']} (limite: {local['raio']} m).", codigo='LOCAL')
    d = valida_descritor(b.get('descritor'))
    # Limite de tentativas por conta: sem isso alguém logado poderia enviar rostos até um passar. Conta toda tentativa (certa ou errada).
    limitar_rapido('rf:' + str(u['id']), *TENTATIVAS_ROSTO)
    # Uma captura real da câmera nunca se repete exatamente. A mesma captura enviada duas vezes é reenvio (replay) de um pedido gravado.
    assinatura = hashlib.sha256(','.join(f'{x:.4f}' for x in d).encode()).hexdigest()
    if bd.execute('SELECT 1 FROM registros WHERE funcionario_id=? AND assinatura=?', (u['id'], assinatura)).fetchone():
        print(f"Ponto recusado: captura do rosto repetida (funcionário {u['id']}, IP {c.ip}).")
        raise Erro(409, 'Essa captura do rosto já foi usada. Faça uma nova captura.', codigo='REPETIDA')
    guardados = json.loads(u['rostos'])
    dr = distancia_modelo(d, guardados)
    metodo = 'rosto'
    # Só o rosto vale. NÃO há mais "confirmar com a senha": quem tem a senha de outra pessoa não pode bater o ponto no lugar dela.
    # (A distância exata NÃO é devolvida ao navegador: ela serviria para ir ajustando um rosto falso até passar.)
    if dr > LIMIAR_PONTO:
        print(f"Ponto recusado: rosto não confere (funcionário {u['id']}, distância {dr:.3f}, limite {LIMIAR_PONTO}, IP {c.ip}).")
        raise Erro(403, 'Rosto não reconhecido. Fique de frente para a câmera, com boa luz, e tente de novo. Só o dono da conta pode bater o ponto.', codigo='ROSTO')
    # O rosto precisa ser CLARAMENTE desta conta: se está bem mais perto do cadastro de outro colega da empresa, é o rosto dele.
    outro = dono_do_rosto(bd, d, u['id'], u['empresa_id'], limite=LIMIAR_DUPLICADO, com_distancia=True) if dr > 0.30 else None   # bem parecido com a própria conta: não precisa olhar os colegas
    if outro and outro[1] + MARGEM_ROSTO < dr:
        print(f"Ponto recusado: rosto parece o de outro funcionário (conta {u['id']}: {dr:.3f}; conta {outro[0]['id']}: {outro[1]:.3f}; IP {c.ip}).")
        raise Erro(403, 'Rosto não reconhecido. Só o dono da conta pode bater o ponto.', codigo='ROSTO')
    if dr <= LIMIAR_APRENDER:
        try:
            aprender_rosto(bd, u, guardados, d)
        except sqlite3.OperationalError:               # aprender é opcional: com o banco ocupado, o ponto NÃO pode falhar por isso
            pass
    tipo, desde = estado_ponto(bd, u['id'])
    agora = agora_ms()
    alerta = sinais_do_ponto(bd, u, tipo, desde, agora, lat, lng, prec_informada)
    try:
        cur = bd.execute('INSERT INTO registros (funcionario_id,empresa_id,tipo,data,local_nome,lat,lng,distancia,metodo,precisao,dist_rosto,ip,agente,alerta,assinatura)'
                         ' VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                         (u['id'], u['empresa_id'], tipo, agora, local['nome'], lat, lng, dist, metodo, round(prec_informada), round(dr, 4), c.ip, c.agente, alerta, assinatura))
    except sqlite3.IntegrityError:                    # dois pedidos iguais ao mesmo tempo (clique duplo): só um vale
        raise Erro(409, 'Este ponto já foi registrado.', codigo='REPETIDA')
    return {'registro': {'id': cur.lastrowid, 'tipo': tipo, 'data': agora, 'local_nome': local['nome'], 'distancia': dist,
                         'turno_ms': agora - desde if desde else None, 'metodo': metodo, 'distancia_rosto': round(dr, 3)}}


def sinais_do_ponto(bd, u, tipo, desde, agora, lat, lng, prec_informada):
    """Sinais que merecem uma olhada da empresa. NÃO bloqueiam o ponto (podem ser falsos alarmes): só aparecem marcados nos registros.
    O servidor não consegue provar que o GPS é real nem que a câmera é real; estes sinais ajudam a notar o que foge do normal."""
    sinais = []
    if prec_informada <= 0:
        sinais.append('GPS_SEM_PRECISAO')           # GPS de verdade sempre informa a precisão; zero é típico de localização falsa
    if bd.execute('SELECT COUNT(*) FROM registros WHERE funcionario_id=? AND manual=0 AND lat=? AND lng=?', (u['id'], lat, lng)).fetchone()[0] >= 2:
        sinais.append('COORD_IGUAL')                # GPS real oscila alguns metros; a mesma coordenada exata várias vezes é suspeita
    if tipo == 'saida' and desde and agora - desde < 2 * 60 * 1000:
        sinais.append('TURNO_CURTO')
    return ','.join(sinais)


def aprender_rosto(bd, u, guardados, novo):
    """Guarda este rosto junto com os do cadastro (as 6 do cadastro ficam fixas; as 7 mais recentes de frente giram).
    É assim que o sistema se adapta a luz, cansaço, barba, óculos… sem o funcionário precisar recadastrar.
    Só é chamado quando o rosto é MUITO parecido com o cadastrado (LIMIAR_APRENDER): rosto duvidoso nunca vira modelo."""
    if min(distancia_rostos(novo, r) for r in modelos_frontais(guardados)) < 0.08:
        return                                                  # quase igual a um que já existe: nada a aprender
    if dono_do_rosto(bd, novo, u['id'], u['empresa_id']):
        return                                                  # parece o rosto de OUTRO colega da empresa: nunca guarda
    # (o cadastro continua comparando com TODAS as contas: um mesmo rosto não cria duas contas em lugar nenhum)
    fixos, giro = guardados[:CAPTURAS_CADASTRO], guardados[CAPTURAS_CADASTRO:]
    giro = (giro + [novo])[-MAX_APRENDIDOS:]
    bd.execute('UPDATE usuarios SET rostos=? WHERE id=?', (json.dumps(fixos + giro), u['id']))


# ---------------------------------------------------------------------- administrador
@rota('GET', '/api/admin/resumo')
def admin_resumo(c):
    exigir(c, 'admin')
    bd = c.bd
    cont = {r['tipo']: r['n'] for r in bd.execute('SELECT tipo, COUNT(*) n FROM usuarios GROUP BY tipo')}
    de = int(c.q.get('de') or 0)
    hoje = bd.execute('SELECT COUNT(*) n FROM registros WHERE data>=?', (de,)).fetchone()['n']
    trabalhando = 0
    for r in bd.execute('SELECT tipo, data FROM registros r WHERE id=(SELECT id FROM registros WHERE funcionario_id=r.funcionario_id ORDER BY data DESC, id DESC LIMIT 1)'):
        if r['tipo'] == 'entrada' and agora_ms() - r['data'] <= MAX_TURNO_MS:
            trabalhando += 1
    sem_rosto = bd.execute("SELECT COUNT(*) n FROM usuarios WHERE tipo='funcionario' AND ativo=1 AND rostos IS NULL").fetchone()['n']
    desativadas = bd.execute('SELECT COUNT(*) n FROM usuarios WHERE ativo=0').fetchone()['n']
    return {'empresas': cont.get('empresa', 0), 'funcionarios': cont.get('funcionario', 0), 'admins': cont.get('admin', 0),
            'registros_hoje': hoje, 'trabalhando_agora': trabalhando, 'sem_rosto': sem_rosto, 'desativadas': desativadas,
            'locais': bd.execute('SELECT COUNT(*) n FROM locais').fetchone()['n']}


@rota('GET', '/api/admin/usuarios')
def admin_listar(c):
    exigir(c, 'admin')
    onde, par = [], []
    if c.q.get('tipo'):
        onde.append('u.tipo=?'); par.append(c.q['tipo'])
    if c.q.get('q'):
        onde.append('(u.nome LIKE ? OR u.email LIKE ?)'); par += [f"%{c.q['q']}%"] * 2
    sql = f"""SELECT u.*, e.nome AS empresa_nome, l.nome AS local_nome FROM usuarios u
              LEFT JOIN usuarios e ON e.id=u.empresa_id LEFT JOIN locais l ON l.id=u.local_id
              {'WHERE ' + ' AND '.join(onde) if onde else ''} ORDER BY u.tipo, u.nome COLLATE NOCASE"""
    return {'usuarios': [{**publico(u), 'empresa_nome': u['empresa_nome'], 'local_nome': u['local_nome'], 'codigo': u['codigo']} for u in c.bd.execute(sql, par)]}


def montar_usuario(c, b, atual=None):
    """Valida os campos enviados pelo administrador. Retorna os valores prontos para gravar."""
    bd = c.bd
    tipo = b.get('tipo', atual['tipo'] if atual else None)
    if tipo not in ('admin', 'empresa', 'funcionario'):
        raise Erro(400, 'Tipo de conta inválido.')
    nome = texto(b.get('nome', atual['nome'] if atual else None), 'o nome')
    email = valida_email(b.get('email', atual['email'] if atual else None))
    if bd.execute('SELECT 1 FROM usuarios WHERE email=? AND id<>?', (email, atual['id'] if atual else 0)).fetchone():
        raise Erro(409, 'Este e-mail já está cadastrado.')
    empresa_id = local_id = None
    if tipo == 'funcionario':
        empresa_id = inteiro_ou_none(b.get('empresa_id', atual['empresa_id'] if atual else None))
        local_id = inteiro_ou_none(b.get('local_id', atual['local_id'] if atual else None))
        if empresa_id and not bd.execute("SELECT 1 FROM usuarios WHERE id=? AND tipo='empresa'", (empresa_id,)).fetchone():
            raise Erro(400, 'Empresa inválida.')
        if local_id and not bd.execute('SELECT 1 FROM locais WHERE id=? AND empresa_id=?', (local_id, empresa_id)).fetchone():
            raise Erro(400, 'Esse local não pertence à empresa escolhida.')
    carga = CARGA_PADRAO_MIN
    if tipo in ('funcionario', 'empresa'):
        carga = valida_carga(b.get('carga_min', atual['carga_min'] if atual else CARGA_PADRAO_MIN))
    salario = None
    if tipo == 'funcionario':
        salario = valida_salario(b['salario_base']) if 'salario_base' in b else (atual['salario_centavos'] if atual else None)
    return tipo, nome, email, empresa_id, local_id, carga, salario


def garantir_outro_admin(bd, uid):
    if not bd.execute("SELECT 1 FROM usuarios WHERE tipo='admin' AND ativo=1 AND id<>?", (uid,)).fetchone():
        raise Erro(400, 'Precisa existir ao menos um administrador ativo.')


@rota('POST', '/api/admin/usuarios')
def admin_criar(c):
    exigir(c, 'admin')
    tipo, nome, email, empresa_id, local_id, carga, salario = montar_usuario(c, c.corpo)
    h, sal = hash_senha(valida_senha(c.corpo.get('senha')))
    # a senha foi escolhida pelo administrador: a pessoa precisa trocá-la no primeiro acesso
    cur = c.bd.execute('INSERT INTO usuarios (tipo,nome,email,senha_hash,senha_sal,senha_iter,trocar_senha,empresa_id,local_id,codigo,carga_min,criado_em,salario_centavos,vinculo_em) VALUES (?,?,?,?,?,?,1,?,?,?,?,?,?,?)',
                       (tipo, nome, email, h, sal, ITER_SENHA, empresa_id, local_id, novo_codigo(c.bd) if tipo == 'empresa' else None, carga, agora_ms(), salario, agora_ms() if empresa_id else None))
    return {'id': cur.lastrowid}


@rota('PUT', '/api/admin/usuarios/<id>')
def admin_editar(c, id):
    adm, bd, b = exigir(c, 'admin'), c.bd, c.corpo
    uid = int(id)
    u = bd.execute('SELECT * FROM usuarios WHERE id=?', (uid,)).fetchone()
    if not u:
        raise Erro(404, 'Usuário não encontrado.')
    tipo, nome, email, empresa_id, local_id, carga, salario = montar_usuario(c, b, u)
    vinculo = (u['vinculo_em'] or agora_ms()) if (empresa_id and empresa_id == u['empresa_id']) else (agora_ms() if empresa_id else None)
    if empresa_id != u['empresa_id']:
        salario = valida_salario(b['salario_base']) if ('salario_base' in b and tipo == 'funcionario') else None     # outra empresa: o salário da anterior não vale
    ativo = 1 if b.get('ativo', bool(u['ativo'])) else 0
    if uid == adm['id'] and (tipo != 'admin' or not ativo):
        raise Erro(400, 'Você não pode remover o seu próprio acesso de administrador.')
    if u['tipo'] == 'admin' and (tipo != 'admin' or not ativo):
        garantir_outro_admin(bd, uid)
    if u['tipo'] == 'empresa' and tipo != 'empresa':
        limpar_empresa(bd, uid)
    codigo = u['codigo'] if tipo == 'empresa' else None
    if tipo == 'empresa' and not codigo:
        codigo = novo_codigo(bd)
    rostos = None if (b.get('apagar_rosto') or tipo != 'funcionario') else u['rostos']
    bd.execute('UPDATE usuarios SET tipo=?, nome=?, email=?, ativo=?, empresa_id=?, local_id=?, codigo=?, rostos=?, carga_min=?, salario_centavos=?, vinculo_em=? WHERE id=?',
               (tipo, nome, email, ativo, empresa_id, local_id, codigo, rostos, carga, salario, vinculo, uid))
    if b.get('senha'):
        gravar_senha(bd, uid, valida_senha(b['senha']), trocar=uid != adm['id'])      # senha redefinida por outro admin: a pessoa troca no próximo login
    if b.get('senha') or not ativo:
        bd.execute('DELETE FROM sessoes WHERE usuario_id=?' + (' AND token<>?' if uid == adm['id'] else ''),
                   (uid, hash_token(c.token)) if uid == adm['id'] else (uid,))
    return {'ok': True}


@rota('DELETE', '/api/admin/usuarios/<id>')
def admin_excluir(c, id):
    adm, bd = exigir(c, 'admin'), c.bd
    uid = int(id)
    u = bd.execute('SELECT * FROM usuarios WHERE id=?', (uid,)).fetchone()
    if not u:
        raise Erro(404, 'Usuário não encontrado.')
    if uid == adm['id']:
        raise Erro(400, 'Você não pode excluir a sua própria conta.')
    if u['tipo'] == 'admin':
        garantir_outro_admin(bd, uid)
    if u['tipo'] == 'empresa':
        limpar_empresa(bd, uid)
    bd.execute('DELETE FROM usuarios WHERE id=?', (uid,))   # registros e sessões do usuário caem em cascata
    return {'ok': True}


def dados_registro(c, b, atual=None):
    tipo = b.get('tipo', atual['tipo'] if atual else None)
    if tipo not in ('entrada', 'saida'):
        raise Erro(400, 'Tipo de registro inválido.')
    data = int(numero(b.get('data', atual['data'] if atual else None), 'Data e hora', 0))
    if data > agora_ms() + 24 * 3600 * 1000:
        raise Erro(400, 'A data e hora não podem estar no futuro.')
    return tipo, data


def funcionario_permitido(c, fid):
    """Administrador mexe em qualquer funcionário; a empresa, só nos da sua equipe."""
    u = exigir(c, 'admin', 'empresa')
    f = c.bd.execute("SELECT * FROM usuarios WHERE id=? AND tipo='funcionario'", (fid,)).fetchone()
    if not f or (u['tipo'] == 'empresa' and f['empresa_id'] != u['id']):
        raise Erro(404, 'Funcionário não encontrado.')
    return f


def registro_permitido(c, rid):
    u = exigir(c, 'admin', 'empresa')
    r = c.bd.execute('SELECT * FROM registros WHERE id=?', (rid,)).fetchone()
    if not r or (u['tipo'] == 'empresa' and r['empresa_id'] != u['id']):
        raise Erro(404, 'Registro não encontrado.')
    return r


@rota('POST', '/api/pontos-manuais')
@rota('POST', '/api/admin/registros')
def criar_registro_manual(c):
    f = funcionario_permitido(c, inteiro_ou_none(c.corpo.get('funcionario_id')))
    tipo, data = dados_registro(c, c.corpo)
    l = c.bd.execute('SELECT nome FROM locais WHERE id=?', (f['local_id'],)).fetchone() if f['local_id'] else None
    cur = c.bd.execute('INSERT INTO registros (funcionario_id,empresa_id,tipo,data,local_nome,manual) VALUES (?,?,?,?,?,1)',
                       (f['id'], f['empresa_id'], tipo, data, l['nome'] if l else 'Registro manual'))
    return {'id': cur.lastrowid}


@rota('PUT', '/api/pontos-manuais/<id>')
@rota('PUT', '/api/admin/registros/<id>')
def editar_registro_manual(c, id):
    r = registro_permitido(c, int(id))
    tipo, data = dados_registro(c, c.corpo, r)
    c.bd.execute('UPDATE registros SET tipo=?, data=?, manual=1 WHERE id=?', (tipo, data, int(id)))
    return {'ok': True}


@rota('DELETE', '/api/pontos-manuais/<id>')
@rota('DELETE', '/api/admin/registros/<id>')
def apagar_registro_manual(c, id):
    registro_permitido(c, int(id))
    c.bd.execute('DELETE FROM registros WHERE id=?', (int(id),))
    return {'ok': True}


@rota('POST', '/api/admin/zerar')
def admin_zerar(c):
    """Zona de perigo do administrador: apaga registros, rostos ou todas as contas (menos a dele)."""
    adm = exigir(c, 'admin')
    if str(c.corpo.get('confirmacao') or '').strip().upper() != 'APAGAR':
        raise Erro(400, 'Digite APAGAR para confirmar.')
    o, bd = c.corpo.get('o_que'), c.bd
    if PRODUCAO and cfg('PERMITIR_ZERAR').lower() not in ('1', 'sim', 'true', 'on'):
        raise Erro(403, 'Apagar dados em massa está desativado em produção (defina TIMETRACK_PERMITIR_ZERAR=1 se for mesmo necessário).')
    print('Backup antes de apagar dados em massa:', fazer_backup('antes-zerar'))
    if o == 'registros':
        n = bd.execute('DELETE FROM registros').rowcount
    elif o == 'rostos':
        n = bd.execute('UPDATE usuarios SET rostos=NULL WHERE rostos IS NOT NULL').rowcount
    elif o == 'contas':
        n = bd.execute('DELETE FROM usuarios WHERE id<>?', (adm['id'],)).rowcount   # locais, registros e sessões caem em cascata
    else:
        raise Erro(400, 'Escolha o que apagar.')
    return {'ok': True, 'apagados': n}


# ====================================================================== servidor HTTP
def calcular_csp():
    """Política de segurança de conteúdo: o navegador só executa scripts do próprio site (mais o pequeno script de tema do
    index.html, liberado pelo hash dele) e só conversa com o próprio site. Segura mesmo se algum dia entrar texto malicioso na página."""
    try:
        with open(os.path.join(PASTA, 'index.html'), encoding='utf-8') as f:
            html = f.read()
    except OSError:
        html = ''
    hashes = ["'sha256-" + base64.b64encode(hashlib.sha256(m.encode('utf-8')).digest()).decode() + "'" for m in re.findall(r'<script>(.*?)</script>', html, re.S)]
    return ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval' " + ' '.join(hashes) + "; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; "
            "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")


CSP = calcular_csp()
INICIO = time.time()
DOMINIOS = [d.strip().lower() for d in cfg('DOMINIOS').split(',') if d.strip()]    # se definido, só estes endereços são atendidos
LIVRES = ('/api/eu', '/api/logout', '/api/senha', '/api/conta/aceite', '/api/publico')   # rotas que funcionam mesmo com senha a trocar / aceite pendente


class Manipulador(http.server.SimpleHTTPRequestHandler):
    BLOQUEADOS = re.compile(r'\.(db|db-wal|db-shm|db-journal|py|pyc|antigo|bak|env|map|md|sh|service|conf|log)$', re.I)
    # SÓ o que a interface precisa é público. Todo o resto (código-fonte em fonte/, backups/, banco, configuração…) dá 404.
    PUBLICOS = ('/', '/index.html', '/css/estilo.css', '/app/app.js')
    PASTAS_PUBLICAS = ('/modelos/', '/bibliotecas/', '/fontes/', '/imagens/')
    ESTATICOS = PASTAS_PUBLICAS             # arquivos pesados e que não mudam: ficam no cache
    timeout = 30                            # conexão parada (ou cliente lento demais) é derrubada em 30 s
    # No Windows o registro do sistema às vezes serve .js como text/plain; fixamos os tipos corretos
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.css': 'text/css',
                      '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2',
                      '.bin': 'application/octet-stream'}

    def __init__(self, *a, **k):
        super().__init__(*a, directory=PASTA, **k)

    # ---- quem está falando conosco
    def veio_do_proxy(self):
        return CONFIA_PROXY and self.client_address[0] in ('127.0.0.1', '::1')

    def ip_cliente(self):
        if self.veio_do_proxy():
            ip = (self.headers.get('X-Real-IP') or '').strip()
            if re.fullmatch(r'[0-9a-fA-F:.]{3,45}', ip):
                return ip
        return self.client_address[0]

    def https(self):
        return PRODUCAO or (self.veio_do_proxy() and (self.headers.get('X-Forwarded-Proto') or '').lower() == 'https')

    def host_ok(self):
        if not DOMINIOS:
            return True
        host = (self.headers.get('Host') or '').split(':')[0].strip().lower()
        return host in DOMINIOS or host in ('localhost', '127.0.0.1')

    def sessao_do_cookie(self):
        try:
            ck = SimpleCookie(self.headers.get('Cookie') or '')
        except Exception:
            return None
        m = ck.get(COOKIE_SESSAO)
        return m.value if m else None

    def cookie_sessao(self, token):
        base = f'{COOKIE_SESSAO}={token}; Path=/; HttpOnly; SameSite=Strict'
        if token:
            base += f'; Max-Age={DIAS_SESSAO * 86400}'
        else:
            base = f'{COOKIE_SESSAO}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'
        return base + ('; Secure' if self.https() else '')

    # ---- cabeçalhos
    def end_headers(self):
        caminho = urlparse(self.path).path
        estatico = self.command in ('GET', 'HEAD') and caminho.startswith(self.ESTATICOS)
        self.send_header('Cache-Control', 'public, max-age=86400' if estatico else ('no-cache' if self.command in ('GET', 'HEAD') and not caminho.startswith('/api/') else 'no-store'))
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=(), payment=(), usb=()')
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        if cfg('CSP', 'on').lower() not in ('off', '0'):
            self.send_header('Content-Security-Policy' + ('-Report-Only' if cfg('CSP').lower() == 'report' else ''), CSP)
        if self.https():
            self.send_header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
        super().end_headers()

    def log_request(self, code='-', size='-'):
        if str(code).isdigit() and int(code) >= 400 and not self.path.startswith('/favicon'):
            print(f"{time.strftime('%d/%m %H:%M:%S')} {self.command} {self.path.split('?')[0]} -> {code}")

    def list_directory(self, path):
        self.send_error(404)

    # ---- tempo real
    def eventos(self):
        """Canal de eventos em tempo real. A sessão vem no cookie HttpOnly (nada de token na URL, que fica em logs e histórico)."""
        token = self.sessao_do_cookie()
        bd = abrir_banco()
        try:
            u = bd.execute('SELECT u.* FROM sessoes s JOIN usuarios u ON u.id=s.usuario_id WHERE s.token=? AND s.expira_em>? AND u.ativo=1',
                           (hash_token(token), int(time.time()))).fetchone() if token else None
        finally:
            bd.close()
        if not u:
            return self.responder(401, {'erro': 'Sessão inválida.'})
        a = {'fila': queue.Queue(maxsize=64), 'tipo': u['tipo'], 'empresa_id': u['id'] if u['tipo'] == 'empresa' else u['empresa_id']}
        with TRAVA_ASSINANTES:
            ASSINANTES.append(a)
        self.close_connection = True
        try:
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
            self.send_header('X-Accel-Buffering', 'no')
            self.end_headers()
            self.wfile.write(b'retry: 3000\n\nevent: pronto\ndata: {}\n\n')
            self.wfile.flush()
            while True:
                try:
                    msg = a['fila'].get(timeout=15)
                except queue.Empty:
                    msg = ': ping\n\n'                      # mantém a conexão viva e detecta quem saiu
                self.wfile.write(msg.encode('utf-8'))
                self.wfile.flush()
        except OSError:
            pass                                            # o navegador fechou a aba / perdeu a conexão
        finally:
            with TRAVA_ASSINANTES:
                if a in ASSINANTES:
                    ASSINANTES.remove(a)

    # ---- arquivos do site
    def caminho_publico(self):
        """Normaliza o caminho pedido e só o devolve se for um arquivo público. Evita '..', %2e, barras invertidas e arquivos internos."""
        bruto = unquote(urlparse(self.path).path)
        if '\x00' in bruto or '\\' in bruto or '%' in bruto:
            return None
        c = posixpath.normpath(bruto)
        if not c.startswith('/'):
            c = '/' + c
        if c.startswith('//'):
            c = '/' + c.lstrip('/')
        if any(parte.startswith('.') for parte in c.split('/') if parte) or self.BLOQUEADOS.search(c):
            return None
        return c if (c in self.PUBLICOS or c.startswith(self.PASTAS_PUBLICAS)) else None

    def servir_arquivo(self, cabeca):
        c = self.caminho_publico()
        if c is None:
            return self.send_error(404)
        self.path = c
        (super().do_HEAD if cabeca else super().do_GET)()

    def do_GET(self):
        if not self.host_ok():
            return self.send_error(400)
        if self.path.startswith('/api/eventos'):
            return self.eventos()
        if self.path.startswith('/api/'):
            return self.api('GET')
        self.servir_arquivo(False)

    def do_HEAD(self):
        if not self.host_ok() or self.path.startswith('/api/'):
            return self.send_error(404)
        self.servir_arquivo(True)

    def do_POST(self): self.api('POST')
    def do_PUT(self): self.api('PUT')
    def do_DELETE(self): self.api('DELETE')

    def responder(self, status, dados, cookie=None):
        corpo = json.dumps(dados, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(corpo)))
        if cookie:
            self.send_header('Set-Cookie', cookie)
        self.end_headers()
        self.wfile.write(corpo)

    def api(self, metodo):
        if not self.host_ok():
            return self.send_error(400)
        url, bd = urlparse(self.path), abrir_banco()
        try:
            if metodo != 'GET':
                # Proteção contra CSRF: o cookie é SameSite=Strict e, além disso, só aceitamos pedidos com este cabeçalho
                # (um site de fora não consegue enviá-lo sem permissão) vindos da mesma origem.
                if self.headers.get('X-TimeTrack') != '1':
                    raise Erro(403, 'Requisição inválida.')
                origem = self.headers.get('Origin')
                if origem and urlparse(origem).netloc != (self.headers.get('Host') or ''):
                    raise Erro(403, 'Origem não permitida.')
            corpo = {}
            if metodo in ('POST', 'PUT'):
                n = int(self.headers.get('Content-Length') or 0)
                if n > 2_000_000 or n < 0:
                    raise Erro(413, 'Requisição grande demais.')
                if n:
                    corpo = json.loads(self.rfile.read(n).decode('utf-8'))
                    if not isinstance(corpo, dict):
                        raise Erro(400, 'Requisição inválida.')
            q = {k: v[0] for k, v in parse_qs(url.query).items()}
            c = Contexto(bd, corpo, q, self.ip_cliente(), self.headers.get('User-Agent') or '')
            c.token = self.sessao_do_cookie()
            if c.token:
                c.usuario = bd.execute('SELECT u.* FROM sessoes s JOIN usuarios u ON u.id=s.usuario_id WHERE s.token=? AND s.expira_em>? AND u.ativo=1',
                                       (hash_token(c.token), int(time.time()))).fetchone()
            for m, rx, f in ROTAS:
                achou = rx.match(url.path)
                if m == metodo and achou:
                    u = c.usuario
                    if u and url.path not in LIVRES:        # senha a trocar / aceite da política pendentes: nada mais funciona até resolver
                        if u['trocar_senha']:
                            raise Erro(403, 'Troque a senha para continuar.', codigo='TROCAR_SENHA')
                        if u['tipo'] != 'admin' and u['aceite_versao'] != VERSAO_POLITICA:
                            raise Erro(403, 'Aceite a Política de Privacidade para continuar.', codigo='ACEITE_PENDENTE')
                    resultado = f(c, **achou.groupdict())
                    bd.commit()
                    if metodo != 'GET' and not url.path.startswith(('/api/login', '/api/logout', '/api/cadastro/', '/api/senha/')):
                        if c.empresa_afetada:                       # a rota disse qual empresa foi afetada
                            dono = c.empresa_afetada
                        elif not u:
                            dono = -1                               # cadastro público de empresa: só os administradores precisam saber
                        elif u['tipo'] == 'admin':
                            dono = None                             # o administrador pode ter mexido em qualquer empresa: avisa todos
                        elif u['tipo'] == 'empresa':
                            dono = u['id']
                        else:
                            dono = u['empresa_id'] or -1            # funcionário sem empresa não interessa a ninguém (só aos admins)
                        publicar(dono)
                    cookie = self.cookie_sessao(c.sessao_nova) if c.sessao_nova else (self.cookie_sessao('') if c.limpar_cookie else None)
                    return self.responder(200, resultado, cookie)
            raise Erro(404, 'Rota não encontrada.')
        except Erro as e:
            bd.rollback()
            self.responder(e.status, {'erro': e.msg, **e.extra})
        except sqlite3.IntegrityError:
            bd.rollback()
            self.responder(409, {'erro': 'Já existe um cadastro com esses dados (e-mail ou código repetido).'})
        except (ValueError, UnicodeDecodeError):
            bd.rollback()
            self.responder(400, {'erro': 'Requisição inválida.'})
        except (TimeoutError, ConnectionError):
            bd.rollback()                                           # cliente lento/caiu no meio do pedido
        except Exception:
            bd.rollback()
            traceback.print_exc()
            self.responder(500, {'erro': 'Erro interno do servidor.'})
        finally:
            bd.close()


class Servidor(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    request_queue_size = 256               # o padrão (5) derrubava conexões quando muita gente bate o ponto no mesmo minuto
    # No Windows, reutilizar a porta deixaria dois programas (ex.: Live Server e este) disputando o mesmo endereço
    allow_reuse_address = os.name != 'nt'


def criar_servidor():
    for porta in range(PORTA, PORTA + 20):
        try:
            return Servidor((HOST, porta), Manipulador), porta
        except OSError:
            print(f'Porta {porta} ocupada, tentando a próxima…')
    sys.exit('Não encontrei nenhuma porta livre. Feche outros servidores e tente de novo.')


if __name__ == '__main__':
    if '--backup' in sys.argv:
        print('Backup criado:', fazer_backup('manual'))
        sys.exit(0)
    if '--restaurar' in sys.argv:
        i = sys.argv.index('--restaurar')
        if i + 1 >= len(sys.argv):
            sys.exit('Uso: python servidor.py --restaurar caminho/do/backup.db')
        restaurar_backup(sys.argv[i + 1])
        sys.exit(0)
    iniciar_banco(zerar='--zerar' in sys.argv)
    threading.Thread(target=manutencao, daemon=True).start()
    if PRODUCAO and HOST not in ('127.0.0.1', '::1', 'localhost'):
        print('AVISO: em produção o servidor deve escutar só em 127.0.0.1, atrás do Nginx com HTTPS (veja a pasta implantacao/).')
    if PRODUCAO and not DOMINIOS:
        print('AVISO: defina TIMETRACK_DOMINIOS=seudominio.com.br para o servidor recusar pedidos com outro endereço.')
    servidor, porta = criar_servidor()
    with servidor:
        print(f"TimeTrack rodando em http://localhost:{porta}  (Ctrl+C para parar){'  [modo produção]' if PRODUCAO else ''}\nBanco de dados: {BANCO}")
        if not os.environ.get('NAO_ABRIR') and not PRODUCAO:
            webbrowser.open(f'http://localhost:{porta}')
        try:
            servidor.serve_forever()
        except KeyboardInterrupt:
            print('\nServidor encerrado.')
