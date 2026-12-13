#!/bin/bash

# ─────────────────────────────────────────
#  Recall — start script
#  Starts both backend and frontend
# ─────────────────────────────────────────

set -e

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/recall-frontend"

# colors
GREEN='\033[0;32m'
BLUE='\033[0;34m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m' # no color

echo -e "${BLUE}"
echo "  ____                     _ _ "
echo " |  _ \ ___  ___ __ _| | | |"
echo " | |_) / _ \/ __/ _\` | | | |"
echo " |  _ <  __/ (_| (_| | | | |"
echo " |_| \_\___|\___\__,_|_|_|_|"
echo -e "${NC}"
echo -e "${GREEN}Starting Recall...${NC}\n"

# ── check python ──
if ! command -v python3 &>/dev/null; then
  echo -e "${RED}Python3 not found. Please install Python 3.12.${NC}"
  exit 1
fi

# ── check node ──
if ! command -v node &>/dev/null; then
  echo -e "${RED}Node.js not found. Please install Node.js.${NC}"
  exit 1
fi

# ── activate venv ──
if [ -f "$BACKEND_DIR/venv/bin/activate" ]; then
  echo -e "${YELLOW}→ Activating Python venv...${NC}"
  source "$BACKEND_DIR/venv/bin/activate"
else
  echo -e "${RED}No venv found at $BACKEND_DIR/venv${NC}"
  echo -e "${YELLOW}Run this first:${NC}"
  echo "  cd backend && python3 -m venv venv && source venv/bin/activate && pip install -r requirements.txt"
  exit 1
fi

# ── start backend ──
echo -e "${YELLOW}→ Starting FastAPI backend on port 8000...${NC}"
cd "$BACKEND_DIR"
python -m uvicorn main:app --host 127.0.0.1 &
BACKEND_PID=$!
echo -e "${GREEN}✓ Backend started (PID $BACKEND_PID)${NC}"

# ── start frontend ──
echo -e "${YELLOW}→ Starting frontend on port 5173...${NC}"
cd "$FRONTEND_DIR"
npm run dev -- --host 127.0.0.1 &
FRONTEND_PID=$!
echo -e "${GREEN}✓ Frontend started (PID $FRONTEND_PID)${NC}"

echo ""
echo -e "${GREEN}────────────────────────────────────────${NC}"
echo -e "${GREEN}  Recall is running!${NC}"
echo -e "${GREEN}  Frontend  → http://localhost:5173${NC}"
echo -e "${GREEN}  Backend   → http://localhost:8000${NC}"
echo -e "${GREEN}  API docs  → http://localhost:8000/docs${NC}"
echo -e "${GREEN}────────────────────────────────────────${NC}"
echo ""
echo -e "${YELLOW}Press Ctrl+C to stop everything${NC}\n"

# ── on exit kill both processes ──
cleanup() {
  echo -e "\n${YELLOW}Shutting down...${NC}"
  kill $BACKEND_PID 2>/dev/null
  kill $FRONTEND_PID 2>/dev/null
  echo -e "${GREEN}Done.${NC}"
  exit 0
}

trap cleanup SIGINT SIGTERM

# keep script alive
wait

