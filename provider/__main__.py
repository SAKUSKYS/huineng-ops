"""Run the operator platform with python -m provider."""

import argparse

from .server import ProviderServer


def main():
    parser = argparse.ArgumentParser(description="汇能智能 · 服务方主平台")
    parser.add_argument("--port", type=int, default=18732)
    parser.add_argument("--monitor-port", type=int, default=18733)
    parser.add_argument("--instance-id", default="provider")
    args = parser.parse_args()
    try:
        with ProviderServer(args.port, args.monitor_port, instance_id=args.instance_id) as server:
            print(f"服务方主平台 http://127.0.0.1:{server.server_port}/ [{server.instance_id}]", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
