"""Isolated HTTPS signing-key endpoint for the Cognito verification tests."""
import json
import os
import ssl
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from ipaddress import ip_address
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest.mock import patch

import jwt
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from app.auth import _keys


def public_jwk(key, kid):
    return dict(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key(), as_dict=True),
                kid=kid, alg="RS256", use="sig")


def test_tls_contexts():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "localhost")])
    now = datetime.now(timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(minutes=1)).not_valid_after(now + timedelta(hours=1))
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ip_address("127.0.0.1"))]),
                           critical=False)
            .sign(key, hashes.SHA256()))
    pem = cert.public_bytes(serialization.Encoding.PEM)
    server = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    with TemporaryDirectory() as temp:
        chain = Path(temp) / "loopback.pem"
        chain.write_bytes(key.private_bytes(serialization.Encoding.PEM,
                                            serialization.PrivateFormat.PKCS8,
                                            serialization.NoEncryption()) + pem)
        server.load_cert_chain(chain)
    client = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    client.load_verify_locations(cadata=pem.decode())
    return server, client


@contextmanager
def local_pool(key, client_id="fixture"):
    paths = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            paths.append(self.path)
            self.send_response(self.server.status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"keys": self.server.keys}).encode())

        def log_message(self, *args):
            pass

    server_context, client_context = test_tls_contexts()
    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        server.socket = server_context.wrap_socket(server.socket, server_side=True)
        server.status = 200
        server.keys = [public_jwk(key, "fixture")]
        server.paths = paths
        server.issuer = f"https://127.0.0.1:{server.server_port}/pool"
        # Trust the ephemeral certificate only on this issuer's actual PyJWT client.
        _keys(server.issuer).ssl_context = client_context
        thread = Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        try:
            with patch.dict(os.environ, COGNITO_ISSUER=server.issuer,
                            COGNITO_CLIENT_ID=client_id, no_proxy="127.0.0.1"):
                yield server
        finally:
            server.shutdown()
            thread.join()
            _keys.cache_clear()
