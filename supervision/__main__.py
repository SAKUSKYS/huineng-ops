import argparse
import json
from pathlib import Path
import sqlite3

from .config import configuration
from .server import MonitorServer, ROOT


def main():
    parser = argparse.ArgumentParser(description="汇能智能 · 本机服务状态监测")
    parser.add_argument("--port", type=int)
    parser.add_argument("--provider-port", type=int, default=18732)
    parser.add_argument("--customer-port", type=int, default=18731)
    parser.add_argument("--db", type=Path)
    parser.add_argument("--config", type=Path)
    args = parser.parse_args()
    try:
        spec = json.loads(args.config.read_text(encoding="utf-8-sig")) if args.config else {}
        cfg = configuration(args.port, args.provider_port, args.customer_port, spec if args.config else None)
        if spec.get("deploymentMode") == "standalone":
            raise ValueError("standalone 独立客户部署不启动监测服务")
        db = args.db or ROOT / spec.get("monitorDb", "data/supervision.sqlite3")
        for item in spec.get("services", []):
            if item["role"] == "customer":
                default = "data/huineng.sqlite3" if item["id"] == "customer" else f"data/instances/{item['id']}/huineng.sqlite3"
                if db.resolve() == (ROOT / item.get("db", default)).resolve():
                    raise ValueError("监测库与客户数据库路径相同")
                if db.resolve().is_relative_to((ROOT / item.get("dist", "dist")).resolve()):
                    raise ValueError("监测库不能放入客户前端目录")
        with MonitorServer(*cfg, db) as server:
            print(f"汇能节点状态 http://127.0.0.1:{server.server_port}/", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    except (TypeError, ValueError, OSError, sqlite3.Error) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
