# Como publicar o TimeTrack na internet

Passo a passo para um servidor Linux (Ubuntu/Debian) com um domínio apontando para ele. Os arquivos citados estão nesta pasta.

## O que você precisa antes
1. **Um servidor (VPS)** com Ubuntu e Python 3.10+ (2 vCPU / 2–4 GB de RAM atendem 500 funcionários; veja `testes/carga.py`).
2. **Um domínio** (ex.: `ponto.seudominio.com.br`) com o DNS (registro A) apontando para o IP do servidor.
3. **Uma conta de e-mail para enviar o código de verificação** (Gmail com senha de app serve para começar; para volume maior use Brevo, SendGrid ou Amazon SES).
4. **Revisão jurídica** da Política de Privacidade/Termos (`fonte/src/telas/Privacidade.jsx`) e conferência com a sua contabilidade/advogado se o uso como registro oficial de jornada exige sistema homologado (Portaria MTP 671/2021).

## Instalação
```bash
sudo apt update && sudo apt install -y python3 nginx certbot python3-certbot-nginx ufw
sudo adduser --system --group --home /opt/timetrack timetrack
# copie o projeto para /opt/timetrack (sem o timetrack.db de desenvolvimento) e ajuste o dono:
sudo chown -R timetrack:timetrack /opt/timetrack

# configuração (senhas ficam só aqui)
sudo -u timetrack cp /opt/timetrack/implantacao/configuracao.env.exemplo /opt/timetrack/configuracao.env
sudo -u timetrack nano /opt/timetrack/configuracao.env      # PRODUCAO=1, DOMINIOS, e-mail (SMTP), OPERADOR_NOME, CONTATO_PRIVACIDADE...
sudo chmod 600 /opt/timetrack/configuracao.env

# serviço (liga sozinho e reinicia se cair)
sudo cp /opt/timetrack/implantacao/timetrack.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now timetrack
sudo journalctl -u timetrack -n 50        # a SENHA INICIAL do administrador aparece aqui, uma única vez

# HTTPS + Nginx
sudo cp /opt/timetrack/implantacao/nginx.conf /etc/nginx/sites-available/timetrack   # troque o domínio dentro do arquivo
sudo ln -s /etc/nginx/sites-available/timetrack /etc/nginx/sites-enabled/
sudo certbot --nginx -d ponto.seudominio.com.br
sudo nginx -t && sudo systemctl reload nginx

# firewall: só SSH e web (a porta 8080 do TimeTrack NÃO fica aberta para fora)
sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable
```

## Depois de subir
1. Abra `https://ponto.seudominio.com.br`, entre como administrador com a senha do log e **troque a senha** (o sistema exige).
2. Faça um cadastro de teste de empresa e de funcionário **num celular de verdade**: câmera e GPS só funcionam em HTTPS.
3. Confira `https://ponto.seudominio.com.br/api/saude` (deve responder `ok`) e cadastre esse endereço num monitor gratuito (UptimeRobot, Better Stack) para receber alerta se cair.
4. **Backups:** o servidor já faz um backup local por dia (pasta `backups/`). Isso NÃO protege se o servidor for perdido: agende `implantacao/backup_externo.sh` para copiar para fora (instruções dentro do arquivo) e **teste a restauração** de verdade uma vez:
   `sudo systemctl stop timetrack && sudo -u timetrack python3 servidor.py --restaurar backups/ARQUIVO.db && sudo systemctl start timetrack`
5. Atualizações: `systemctl stop timetrack`, substitua os arquivos (mantenha `timetrack.db`, `backups/` e `configuracao.env`), `systemctl start timetrack`. O banco se atualiza sozinho e faz um backup antes.

## Limites que você precisa conhecer
- O banco é **SQLite**: adequado para centenas de funcionários em **um** servidor. Quando passar de alguns milhares de funcionários ativos, ou precisar de mais de um servidor, migre para PostgreSQL.
- O servidor **não consegue provar** que o GPS e a câmera são reais (isso roda no aparelho da pessoa). O que ele faz: impede reenvio da mesma captura, marca sinais suspeitos nos pontos (a empresa vê no painel) e guarda IP/aparelho para auditoria. Trate o sistema como controle de apoio, não como prova absoluta.
- Os dados do rosto ficam no banco **sem criptografia própria** (só permissão restrita de arquivo). Use disco criptografado no servidor e backups criptografados.
