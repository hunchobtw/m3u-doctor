# Formula ready for hunchobtw/homebrew-tap (place at Formula/m3u-doctor.rb)
# Users install via:
#   brew tap hunchobtw/tap
#   brew install m3u-doctor
#
# After publishing release tag v1.0.0 on GitHub, compute sha256 with:
#   curl -sL https://github.com/hunchobtw/m3u-doctor/archive/refs/tags/v1.0.0.tar.gz | shasum -a 256

class M3uDoctor < Formula
  desc "Zero-dependency CLI to validate, clean, probe, and EPG-match M3U/XMLTV playlists"
  homepage "https://github.com/hunchobtw/m3u-doctor"
  url "https://github.com/hunchobtw/m3u-doctor/archive/refs/tags/v1.0.0.tar.gz"
  sha256 "55afcc564f608440aa60c9e382313f7b5c57d9b3dac19344241589efc3ff9d8f"
  license "MIT"
  head "https://github.com/hunchobtw/m3u-doctor.git", branch: "main"

  depends_on "node"

  def install
    libexec.install "bin", "src", "package.json", "LICENSE", "README.md"
    chmod 0755, libexec/"bin/m3u-doctor.mjs"
    bin.install_symlink libexec/"bin/m3u-doctor.mjs" => "m3u-doctor"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/m3u-doctor --version")

    (testpath/"sample.m3u").write <<~EOS
      #EXTM3U
      #EXTINF:-1 tvg-id="demo.1" group-title="Demo",Sample Stream 4K
      https://example.com/stream.m3u8
    EOS

    output = shell_output("#{bin}/m3u-doctor validate #{testpath}/sample.m3u --json")
    assert_match '"valid": true', output
  end
end
