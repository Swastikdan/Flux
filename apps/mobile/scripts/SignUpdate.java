import java.nio.file.*;
import java.security.*;
import java.util.*;

class SignUpdate {
  static String env(String name) {
    return Objects.requireNonNull(System.getenv("FLUX_ANDROID_" + name), name);
  }

  public static void main(String[] args) throws Exception {
    var store = KeyStore.getInstance(Path.of(env("KEYSTORE")).toFile(), env("STORE_PASSWORD").toCharArray());
    var alias = env("KEY_ALIAS");
    var cert = store.getCertificate(alias);
    String fingerprint = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(cert.getEncoded()));
    if (!fingerprint.equals(env("CERT_SHA256"))) throw new SecurityException("Unexpected Android signer");
    var key = (PrivateKey) store.getKey(alias, env("KEY_PASSWORD").toCharArray());
    String algorithm = switch (key.getAlgorithm()) {
      case "RSA" -> "SHA256withRSA";
      case "EC" -> "SHA256withECDSA";
      default -> throw new SecurityException("Unsupported Android signing key");
    };
    var signature = Signature.getInstance(algorithm);
    byte[] message = Files.readAllBytes(Path.of(args[0]));
    Path previous = Path.of(".build/previous.txt");
    if (Files.exists(previous)) {
      var lines = Files.readAllLines(previous);
      signature.initVerify(cert);
      signature.update((lines.get(0) + "\n").getBytes(java.nio.charset.StandardCharsets.UTF_8));
      if (lines.size() != 2 || !signature.verify(Base64.getDecoder().decode(lines.get(1)))) {
        throw new SignatureException("Invalid previous Android manifest");
      }
    }
    signature.initSign(key);
    signature.update(message);
    byte[] signed = signature.sign();
    signature.initVerify(cert);
    signature.update(message);
    if (!signature.verify(signed)) throw new SignatureException();
    Files.writeString(Path.of(args[1]), Base64.getEncoder().encodeToString(signed));
    if (args.length == 3) Files.writeString(Path.of(args[2]), Base64.getEncoder().encodeToString(cert.getEncoded()));
  }
}
