#!/bin/sh
# Backup do banco + cópia para FORA do servidor (se o servidor inteiro for perdido, o backup local some junto).
# Agende com:  sudo crontab -u timetrack -e    →    30 3 * * *  /opt/timetrack/implantacao/backup_externo.sh
# Troque a linha "DESTINO" pelo seu: outro servidor (scp/rsync), ou um bucket (rclone: Backblaze B2, S3, Google Drive...).
set -eu
cd /opt/timetrack
ARQUIVO=$(python3 servidor.py --backup | sed -n 's/^Backup criado: //p')
echo "Backup local: $ARQUIVO"
# --- DESTINO (escolha um e remova o '#'):
# rclone copy "$ARQUIVO" meu-bucket:timetrack-backups/
# scp "$ARQUIVO" usuario@outro-servidor:/backups/timetrack/
# Os backups contêm dados pessoais (inclusive biometria): o destino precisa ser criptografado e de acesso restrito.
# Mantém só os 30 backups manuais mais recentes aqui:
ls -1t backups/timetrack-*-manual.db 2>/dev/null | tail -n +31 | xargs -r rm --
