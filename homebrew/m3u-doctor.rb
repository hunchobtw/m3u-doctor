# Formula ready for hunchobtw/homebrew-tap (place at Formula/m3u-doctor.rb)
# Users install via:
#   brew tap hunchobtw/tap
#   brew install m3u-doctor
#
# After publishing release tag v1.1.0 on GitHub, compute sha256 with:
#   curl -sL https://github.com/hunchobtw/m3u-doctor/archive/refs/tags/v1.1.0.tar.gz | shasum -a 256

class M3uDoctor < Formula
  desc "Zero-dependency CLI to validate, clean, probe, and EPG-match M3U/XMLTV playlists"
  homepage "https://github.com/hunchobtw/m3u-doctor"
  url "https://github.com/hunchobtw/m3u-doctor/archive/refs/tags/v1.1.0.tar.gz"
  version "1.1.0"
  sha256 "49f3d87f27fa629a37a8e0dd678d5f15bcdd5195277ecbde9045f18289f73ad7"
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
