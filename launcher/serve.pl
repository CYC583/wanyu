#!/usr/bin/perl
# macOS / Linux launcher. Uses only the Perl that ships with macOS; nothing to install.
use strict; use warnings;
use IO::Socket::INET; use Cwd 'realpath'; use File::Basename 'dirname'; use POSIX ();
my $root = realpath(dirname(realpath($0)) . '/../dist') or die "dist folder is missing\n";
my %type = (html=>'text/html; charset=utf-8', js=>'text/javascript', mjs=>'text/javascript', css=>'text/css', json=>'application/json', wasm=>'application/wasm', webp=>'image/webp', jpg=>'image/jpeg', png=>'image/png', svg=>'image/svg+xml', woff2=>'font/woff2', woff=>'font/woff');
open my $hf, '<', dirname(realpath($0)) . '/headers.txt' or die "headers.txt is missing\n";
my $headers = join '', map { s/[\r\n]+$//r . "\r\n" } grep { /\S/ } <$hf>;
my ($server, $port);
for $port (5188 .. 5207) {
  $server = IO::Socket::INET->new(LocalAddr=>'127.0.0.1', LocalPort=>$port, Listen=>64, ReuseAddr=>1) or next;
  my $url = "http://localhost:$port/";
  print "\n  萬羽已啟動：$url\n  看完後關閉這個視窗即可結束。\n\n"; $| = 1; print '';
  unless ($ENV{NO_OPEN}) {
    if ($^O eq 'darwin') { system('open', '-a', 'Google Chrome', $url) == 0 or system('open', '-a', 'Microsoft Edge', $url) == 0 or system('open', $url) }
    else { system('xdg-open', $url) }
  }
  last;
}
die "No free port\n" unless $server;
$SIG{CHLD} = 'IGNORE'; $SIG{PIPE} = 'IGNORE';
while (1) {
  my $c = $server->accept or next;
  my $pid = fork;
  if (!defined $pid || $pid) { close $c; next }
  close $server; alarm 120; handle($c); close $c; POSIX::_exit(0);
}
sub handle {
  my $c = shift; binmode $c;
  my $line = <$c> // return; my $host = '';
  while (my $l = <$c>) { last if $l =~ /^\r?\n$/; $host = lc $1 if $l =~ /^host:\s*([^\s:]+)/i }
  return reply($c, '403 Forbidden') unless $host eq 'localhost' || $host eq '127.0.0.1';
  my ($method, $path) = $line =~ m{^(GET|HEAD) (/[^ ?#]*)\S* HTTP/} or return reply($c, '405 Method Not Allowed');
  $path =~ s/%([0-9a-fA-F]{2})/chr hex $1/ge;
  $path .= 'index.html' if $path =~ m{/$};
  my $file = $path =~ /\0/ ? undef : realpath("$root$path");
  return reply($c, '404 Not Found') unless defined $file && index($file, "$root/") == 0 && -f $file;
  open my $f, '<:raw', $file or return reply($c, '404 Not Found');
  my ($ext) = $file =~ /\.([a-z0-9]+)$/; my $t = $type{$ext // ''} // 'application/octet-stream';
  print $c "HTTP/1.1 200 OK\r\n${headers}Content-Type: $t\r\nContent-Length: " . (-s $f) . "\r\nConnection: close\r\n\r\n";
  return if $method eq 'HEAD';
  my $buf; while (read $f, $buf, 262144) { print $c $buf or last }
}
sub reply { my ($c, $s) = @_; print $c "HTTP/1.1 $s\r\n${headers}Content-Length: 0\r\nConnection: close\r\n\r\n" }
