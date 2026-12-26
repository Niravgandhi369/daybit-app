/**
 * Daybit Known Application Icon Registry
 *
 * Bundled offline high-resolution application icons for known, recognizable applications.
 * Ensures the website and shared dashboard display authentic application-specific icons
 * matching the visual presentation of the Windows desktop application.
 *
 * Invariants:
 * 1. Offline, zero-network-call, zero-external-CDN resolution.
 * 2. Strictly identity-based matching (never assigns a branded icon merely because two apps share a category).
 * 3. Graceful null return for unknown apps so caller can render category fallback icons.
 * 4. Transparent background compatibility for seamless rendering in both light and dark themes.
 */

export const KNOWN_APP_ICONS: Record<string, string> = {
  'antigravity': "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAADwElEQVR4nO2XTWhdRRTHf/NxP967ue8lsWhLtVVpLKXULsQuKuKiKHWh7ly4V4RurKggLqKCWFAbAqLQTUFRENGFC6UuC4IKClpriYJgqTRia5N38z7uzJ0ZeaWWJE3NS5NYBP8wizP33HP+M+fPzBwxesNNgUvI85yiKP42/5U5yXWGvN4ExNZbt10uwfWAnl+PldSxPVfQrQTGe/JIXLMG9LWw/uzNnPj8MLULEem5iPhPxekLins/P7H+Gvj4wzFaoklbN+jojG5cw8QxWxLB23fdsWICeiXOc0XFrByhIzR1LSljSRWDSxz1xPLgBo0AwnqJcPz9u/FlRNRNSOc0eQH5TGB41pLN9shaJVmnZOdXp9ZehN57zrsGrqohfZ0kJMxJQSdy2LjEpj2cbVO5zuUYayrCZ449xvlWHVvlYGqkIaWNpqc8ZVxikg7GzmFdwZ5Nm/j67NnBdoAB8UfRoFs2sKYJNieu6hROUiqBiUqqPoGqhXEZr+7dz76Pjq4dgRACM+UoPTOCK5uEqokyNRKvqTz0MBjVwyQ5xg9hyAZdF7pfk/lYbPfx0AcvUhRDmHIEZ4cJZgjl6pQ+ukjACIdVXWyUYUKGEUOoNLpqvPlzehARzhRNbDlCZYZxtkGwGdKlKB/hAOs9VtRwukYl6liZMfHEu7xw9PG1EWG3N4ozI3jTwLshgq2Dj5BOYYPAiYAjJogEpxMqmWKq9iChWZZAlKaYS8lD1R81XJUgvaIKEokgBPD9UEIT+kMmVCpBSrV6Ajc+e4TKNKDKL67cVTH+m7f46dgbC/x2j0+DUQQ0XmicjLjvkVf45J0DqxNh8MOXkweXcPa1rYh0+Aq/Xw6PMXbgOzrEIARCKLLbHlidCF2nxWaXEVxK8AkirjNnFXnKkuL69tDt7H7uN7oohJAE5OqeZLsmfkC4Wv+2Aa+ZGt/Icvj+9S2USLpO0naafQePX7sGFDmVTy8q/tfDOxgEwTtCLChN3xDQ2PaP/vJqH/ZM/owMMTJoCIqy12FQnHhpI8YLyv4p6WB0886VXcdSaXY8/yVlGWGt5vTkLkLwrAhmlpuf+p1ECVLtOTmxfUk3vZQI75+cot2NEGimj+yl1Zpd8NNg7z8JicCagHCCOw/+yBcv37K8CB89MoUKEQpNOfUpZWdh8pXgzMQY/X1zASqh2X94+gofOd/Yfs/DxDIhEorjT2/g5HtPslqcOrQJVZ4mCIHtBcSi01Esbs3OTZ8hyZrr0IYJvLc0myML/MR/tjEp/m9OWRv8BVqfD5Wb7JaIAAAAAElFTkSuQmCC",
  'brave': "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAFUUlEQVR4nKWXe2wUVRTGf3faLqWlESwPG2lokVag0PJK1QQjkAJtoAUMC9WgRBMBA0FBEiGRGK1oiNEihoD/gJVAwAICKsWAaEVUKAYi2BToAw0vBcRa2m3Z7h4zM7s7O51dWsqXzM6de8+933fPOXPurKKLkCnJS2nutQ6/TyECPh/GXfz2tl/A2/alOtdW1JV1tS6RF/QtpDWxFESZHQLKbNrbgZ+Y2OmS2ePD+xYgIkpm9c/Bk7AHv6aBThQgC6HDsyFCKZT2qmTGLQ6uE41DOUjd8em0JXyBN3EkbT2U4dN2NPz+gIv1u4DfZ7V9gbHguGUj+EK2V9HkeVXPt1EFSDFp+PkBITXkoNvJ0JxkJ9XjbBD6LAHGWDAPApeeGz6v2W+iFUWRauCQQ4C46QccB9JtLumXBgVvwJnjUFsDN25ASgpMmwf58yAuDiorYOtGOH8WeiZCegaMfgJ+OgJHD5ph0ZlMHR5imaRq+cUu4EWSaOIK0CtEHhcPJcdg8Bi6hcZbMH0sXGqw+1xjvKrjWMDHgf7NNKHYZ1vghY+6T67jgT6wcRfEuSxyoSFIriO2w5ScUGtcEeQtAF87fF0KtSegrQWSUyE7D0YVQHyiaavH+nglVB6EuhrQYiBtCCx6HUaMgeVvw9qVZgg0BspQklUNN23M4makuBHjei5J5NY1CcHnEzn9jUhpscgzLtPmPbc1XlYqkoZ5FU8U2bNVpKXZPn/6WJH0gE0aCyN5YHyolT0Zeg+wRvQSkDPFvBr/hnXF0C/wouh4KBVSUmHLAXh0hDMU+vwZz8LZXwPPBtcnZjOIGDMrDZw7Bv9ciRLX/pA1AQaPtvqGjYYhwyKT6/B64dDeMHeHcQUhgpI5XA+FYVmWyH83xIE2j8iiVJGG36w+v18k50GRC9VO+/Z2kZdnWyHSw5DJ0CCvFmwoZaTIdyFFl36HNfngacKGivVw6yoMDK1hngXpmWaihUMvUqsWQMWugJ2x+8vqPDUOAQaEw4Sj/iSsLYQ7rVZfwyn9sIELVeC9Y5LUVoOnGapP26ZTshzKN1vVxixItlKs2SZo9kED1ZXw6SvW85IyKFwBKydAQSI8mQBFWZAxHPZVWXa7y2DLOotYhynkcFQBaid1wB8OEXc8VjvWBcUlsP4UPJwBrnjYsB8+3gF9+1t2rZ7IJ47rbh4wYQ+DjtynHV0MygL3MpgwEyYWOsenhs0JekCoUeeMcn8XASpCGPRdd8TZo7BpBXxVBts3OMddYXOCnxHKuTnNMTGGI46+navNMhwMx+53YHUeeFogPgHWLIHX5sP1a/YEDPeAWYYdm1NO6SBzOINgryqDx0LG4/BzuVnrJy+FKS+Z58HBz2HTB1B/Hqa5oakRDu+3GMwQ+OlNsjrNv50LcKOnb1jqhx3Pc0sgfzG4enaYJOb7ru/82iWLOHjXqFL15Hbtm1CLkIhBpGQ4yY2tKHhkmFkjDEHY7/4IuUU0AS6jIrY5+r2t8P4s2LbSPILDsXcbzHwMLl8MExUukIouC1BbadZLSURx+pb2rYU3p0LjTWhvh3eXwrJ50NriMA2w1DGfHyNyEQUyl0z8nASSIhrodSZxEMQPgKoT0BJldTP+s1V95A2paAIMEW4modiF0CeigNtg+Eq/hxW+MPiIYbmqY323/pioco4QyziU9Q1nqetkG4o/iSXvbuSdCjDW2U49wlPAKr0MdWYfIC9Dka1q+b5z03uA/t0IfAaMsoVAv/QcUPyFsFBd7PB1fb9/TglAlXOGPuSieAuFt8PwDnqQdS/k9wUpIlsmcUByqZLhzOjuOv8D921uwWqaItUAAAAASUVORK5CYII=",
  'chrome': "data:image/png;base64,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",
  'daybit': "data:image/png;base64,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",
  'explorer': "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAADPElEQVR4nOVXPW8TQRB9d7lgIkOCMCgoNIiEdIhI9EGigwYQ0NDR0CAK/gYVBX0kEB1IpIMGQQc/gQIpfEhIhCJxnDj23c6i2Z317t35Yl/kCk4+7c5+zLx5M7O3Bv73J9pYwwqADwDmxlj/EcDNc/exNSkAcQ3j/Fzh9RtrODFJAHM191wC8HSSIdBaT0hZVD1nbGjzs621uZ5kClAE0Jggmq3zmF++iiMzJwEoALy50CLzfa0AzWPchi9hd+vXjWSzDex0AeK1B4A4vbCIpYurmGudAVQbSDcBnVl3jHE24tzkPknLj1MuYISO5mwL0Z/PD3Vr4YIsDpUVULOc7QHpb4BSv9ZxO+C1MJ6bD0HaNmnNnwW6X8sKTEwcamlpv6BYFJZAjAFMxhP0vgPU8+iGKatlRNfSlUDt16btMJ5WhgCDxQV0o5TVATx0D0EbAAO6qjZW0XkYEN5ZbaqBAgA1aDscYKtfByXK/eoQ1Em2USDEmDfs9JJjYDIZXQIscbaHjxh3B5SwkYwMQWWcR4Fwcc7H3IOwwBJ/ZI5p5MDqGB5nx7KhPidTdRXwYtIEUi5+GppGxFnGIgERx4SYZTPu7YSgkhwDooyI0E8J250U7U4fyoDgOZ4uJ6CPs7QRYSoCjs1EON4EGonGVBQyN6wMtfey11f48q2D13vX8HL/LnbUjLXNHymy3vG6oswfMQbK4yzPxh08OPUKj5beotnQSOJyYiaDKhAGFBG2d/p43rmNF9074rQod0YDI3k5D2grbeDJz3uIkeLx8jvE0xKOAEQ8CIEAUZnCbjfFm/51q5jpV8rmglJGJmmtHL7FOYLOFJ79uIVePwPxJUUraP68U2b6SXgOuMRLU4V2ehSaNxQprpDNumGy1tjOGsiyDKQixFNDc4B89hOZJDQeBBRHn94DvS4OuPb5+990A93FlRwg631k9QWsJ+VzQGqU6RMFPEaXV3NyOQkLiaiEPZH5jmgLKChZXTyKzcsLbSw9rYXEK1AeAqoCaOxwPwqOYpRCQIMEcQyEpXVQnEdWiXHMl5/rx4Bat4glO4WBMLNLGU7lTLdz9g37Npf8BdfsNfmQsb318f4M/MvPX3/DZleqZrn1AAAAAElFTkSuQmCC",
  'figma': "data:image/svg+xml;utf8,<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 38 57\" width=\"38\" height=\"57\"><path fill=\"%231abcfe\" d=\"M19 28.5a9.5 9.5 0 1 1 19 0 9.5 9.5 0 0 1-19 0z\"/><path fill=\"%230acf83\" d=\"M0 47.5A9.5 9.5 0 0 1 9.5 38H19v9.5a9.5 9.5 0 1 1-19 0z\"/><path fill=\"%23ff7262\" d=\"M19 0v19h9.5a9.5 9.5 0 1 0 0-19H19z\"/><path fill=\"%23f24e1e\" d=\"M0 9.5A9.5 9.5 0 0 0 9.5 19H19V0H9.5A9.5 9.5 0 0 0 0 9.5z\"/><path fill=\"%23a259ff\" d=\"M0 28.5A9.5 9.5 0 0 0 9.5 38H19V19H9.5A9.5 9.5 0 0 0 0 28.5z\"/></svg>",
  'notion': "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAFuUlEQVR4nL1X3UuUWRj/nXc+/NbRIna9KFO7sDFMKLRN2Ir6C9rUsg9Kugu6MNZSQsR0L6RsNcEuNoLAjJZuulikiK6iWCRkrW1yyyICKSvdsdGZceZZfqc50+tHNn3tAz/O+54573meec7v+ThKRGATdwxJAFJjyACQCSALgAdAzgLwxMA16QBcAMYA/AGgA8BfdiVKqffPkUhEWZb1A4BKAPkxZdwkLWZAcjQaTZqZmXGHQiFnKBRyTE9Pq0AggLdv32JychJ+vx8TExMYHx/XCIfDyM/Px9atW7Fs2TIfgF9EpE8pFZxrhBKRalo5MjLync/ni29CvHnzRoPPVEBQGRVPTU1henpaK5uZmQE9aVkWHA6H3jgUCmH9+vVobm7Gtm3bgkqpiwDaAAzP8oaIDA0ODnpramrw8OFDPcmNnE4n3G43kpOTkZqaivT0dGRkZCArK0vD4/EgOztbjwTnMjMzNfjvBgYG0NnZidHRURw6dAiHDx+mN/4G0CIivyulwlqZiIQ6OztJBHE4HHLkyBG5efOm3LlzR4aGhmRkZERGR0dlfHxcAoGAhMNhiUajkoj4fD6pqakRl8slFRUVcuPGDU4HROSsiORp/olIpL29XRtAlJaWyrVr1+Rrid/vl46ODvF4PJKTkyPNzc3y6tUr/vSniPzoxBy5e/cuqqurUV9fj/3792vX85x5psFgUIPnT5ALhoiGjHPB3znyWF6/fo2mpibcunUL3d3d6woKCn6d5wEDp9MpJSUlsmnTJikrK5Pi4mIpKCiQ3Nxc/U/S09PF7XaLZVnzvl1or7S0NMnKyoqvP3PmDL0QmucBI2T24OCgJmJSUtIsQi5ZskSPaWlpGvSSIakZzTNh1pHYx48fR39/v/Yog+CDBlA2b96sPyDLqTwlJUUbQ7hcLg1uytCzJ5fFZM2aNdoAs9652OLy8nJtxOdKNBpFJBLRymjoQuL8lA1fvnypE5PJghxLSkoY3/E1TGbnzp3ThDPErKqqwp49e77MgPv37+PAgQN48uSJPj+DgwcP4vTp0/o4KM+fP8eDBw+0m/nvjx07hoqKig/uayVqAHlQW1urMx29QA8wPM+fP48rV67E123ZsgU9PT1YsWKFJl5lZSVWrlz55Qbk5ubqvLB8+fJZ8zyGlpYWPHr06P2mljUrmhYTK1EDzGamfDPMDJPv3buHtrY2naQ+VSx8ptC1RUVF8ffe3l5cunTp/zOguLgYR48e1QmKwtLc2tqqo8B+BN/MgGg0ip07d2LHjh3xOZbzEydOaIImmpiszzWAXGByaWhoQGFhYXz+8uXLuHDhwrc3wMjq1at15TR5gERkXnj27FlCR2HhKwi7qe3bt8ffmQV5DImIxeM0RPoUsbuYRaqxsXHRhLOYASOlpaU6w31M7FWPrJ8bFTwKe9GZ0/J/0IDfysvLZ5jlFhMWFabcx48f6/fu7m7s27cPT58+ja9hwdm9e3f83ZTxxcQJ4KzL5VrX2Nj4kykiCwkVXb9+nS22zoJsSFatWoWlS5fG13Cuvb0dGzZs0C0bR3uELCgiQhSKyAC74KKiongr1dDQEG8u2Qkn2g0vJPyWXfWuXbv03qdOneJ02BzYPwDqvF5v78mTJ7/fu3cvxsbG8OLFC11yGU6sA4Qpwww38oD/lAXJflMyfYB9JLjf7du337n+HVeivJjYHVILoKurqyulrq5Os3vjxo063ZoOmIrMrch0yTTIfkP6mOTl5aGvrw9lZWXDmtLmIxFxKqVag8Hgz2Q0bzYLbUjrmXhMw0qimYbVNKv25tQO3qbWrl0Lr9c7rpSqjwezzQiPUqrH7/dXXb16FcPDw1oJw3Rup0tl9BKVx5rVqMvlIiIOhyNMKKXY/rJOM26JSQAMpYsi0j/PgNhzrlKqCQDTWzbvmuw9Yh8TfgD/xjAxB2berGVK5LdTNiM4F6Gu/wANTeuRj8kKGwAAAABJRU5ErkJggg==",
  'slack': "data:image/svg+xml;utf8,<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 127 127\" width=\"127\" height=\"127\"><path fill=\"%23e01e5a\" d=\"M27.2 80c0 7.3-5.9 13.2-13.2 13.2C6.7 93.2.8 87.3.8 80c0-7.3 5.9-13.2 13.2-13.2h13.2V80zm6.6 0c0-7.3 5.9-13.2 13.2-13.2 7.3 0 13.2 5.9 13.2 13.2v33c0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V80z\"/><path fill=\"%2336c5f0\" d=\"M47 27.2c-7.3 0-13.2-5.9-13.2-13.2C33.8 6.7 39.7.8 47 .8c7.3 0 13.2 5.9 13.2 13.2v13.2H47zm0 6.6c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H14c-7.3 0-13.2-5.9-13.2-13.2 0-7.3 5.9-13.2 13.2-13.2H47z\"/><path fill=\"%232eb67d\" d=\"M99.8 47c0-7.3 5.9-13.2 13.2-13.2 7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H99.8V47zm-6.6 0c0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V14c0-7.3 5.9-13.2 13.2-13.2 7.3 0 13.2 5.9 13.2 13.2v33z\"/><path fill=\"%23ecb22e\" d=\"M80 99.8c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V99.8H80zm0-6.6c-7.3 0-13.2-5.9-13.2-13.2 0-7.3 5.9-13.2 13.2-13.2h33c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H80z\"/></svg>",
  'snippingtool': "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAEnUlEQVR4nLVWzWtcVRT/3fveJKmQxIhmkhg6VrG0+WuSfigW23QrLgwu3XS6cKlkL1YSwY22CS7culAQRKiSpthEpIO1mhaaZKIBO++eI+fcd9+892aSmQR6mMfcd+675+N3vq5p/vPv80S0yMzzzAwlY2D8CsILD2BgZM94PqXfy9fWWugX2UEsAVgYGx3ewSEUB+VJksA5B5FprUEUWRXtiOAS4TMia2CjSLXIu/BFk7URbGQRyZ6YzvqbT3VcPcwAs9PcY1G+u/whWl9+lG2MrjxSb3dmXyocGL75N6yx2D03nvHsuQUMX/4AcRQrEnkYXhgdCS9dyRIxkuaTgnIhcgRy4iE6+URF3q1Fz5dQpYrlCRE91ACkR8okTmSOdGx0siVUPlcITP0pF4oFZjs81mmZxrPLgcjCCMwlEsXkEhjEum+7Wt9JZru5x5JMkgdETvGIRICNNAc02ciHQo01Vv+JCc4RkqSFb7/7QUGZOXMakxPjPhdSB14cGz3UkljgAktM07KSX4BfFGrmW4XV5OJi2UeCyGY5sXb3V62k6alJgdZ/34Ni0ZgQYWeundWhCuJYK9wzbF6gt5LUBFNIyrv3NjBRHdeSNAeEsWAASeK4YlarChGaoREaU4qQLHMe5g2QpVSPY4bpIxHjA4ogqOtUXP5GOqKEMUdOwxok9DLAGIW3g0zIdCmpzv12e/YVUN7z5/oxAKxtd+TmFpK08Uj8hOfVFpV3E1puTG0De+qHplnw0MeUhaOHNf49lAurbID2w9ynZ1cfzwJYBFCTaiJCg5kXNi9WVzUJRUDzfLUgZOSWnwUHwejPeag7EEj1E7ugfEURkQSVLklcY8bKq1/8NWd9EnX2fKnnbo+EKUmcZrp2P+rysNPmlU7XRXIMcly/d37cbF6sGlmnvMX4oEC1Wq2C9+2k5kL/T1ot7DX3CmfFwKf/PfUd0w3WxPPNN6rXw/7vlyav15b/rBOhplUgbTe+8D6Srz7OhGw0ttAP/dG4j8rAoJ+E6UBa+fqb7J1OXfKNthxCQYAY5vGTHRbYBC4JhcaIGd//+AuMlKKO2HzJhTVjf38fu9vbGoqzMzPKv7O25kOTGrB08i1t40SoN65MKQrTnz64RsR1Zm7EwhCopPT0WqXDh/Ba7WX8dHvNexHGbPAq996LgqdMXJ++8aDujfEJKZWQGeAnXLt9Tk9VVcntn++okF60vr7u23eJnFPl2R0hNaDBhIVH79ZWNQQe2nCEMxQ0o50Pj3qcE+wFsibrJzc+Kyi9euVtDA4M6kh+/dTJHuMYWALLBbJ9mUKY+zKKjUUUS2gy+zy0GgannWroxHNFoXGMykAFURQv90IuBvNCup7PV5mf/f7dIMr4mn7MsHoh8TfgoaETBaFyGxLllUrlvV4GmH4SqRt1aa9pkjJ+e3Oiv/sYdBgdW3m5vWZJdhSyxzGgR3t99gaQo5oo2rhQbK++Yo5mQHw8Azz03fjl29EzQoAb4m1t+eG1wJP26hINQeMossxxquCVzx/OEvFKqbuF9jq39U5ttV9Zx0Lg/uWpVXI855HwiZeuj6RcZP0Pa0aWMfc9M6sAAAAASUVORK5CYII=",
  'telegram': "data:image/svg+xml;utf8,<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" width=\"24\" height=\"24\"><circle cx=\"12\" cy=\"12\" r=\"12\" fill=\"%2324A1DE\"/><path fill=\"%23ffffff\" d=\"M5.4 11.9l11.4-4.4c.5-.2 1 .1.9.7l-1.9 9.1c-.1.6-.6.8-1 .5l-2.8-2.1-1.3 1.3c-.2.2-.3.3-.6.3l.2-2.8 5.1-4.6c.2-.2 0-.3-.3-.1l-6.3 4-2.7-.9c-.6-.2-.6-.6.1-.8z\"/></svg>",
  'vlc': "data:image/png;base64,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",
  'vscode': "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAENElEQVR4nLWXa0wcVRTH/3dmtsvyWrpLLKzKoxSCgvRhQo2pX2r5YDWk9oPPNqkhMZpaI1FjX1jxgX2oLdXEmBptWqLQR0w0IYqKETEmTUmFQqo1qWzbVAPsFljY2d2ZucfMrmsLOw/iwkkmmTn33PP/zT1n7swwLIBVvfHtvUpZxWFZYyUiEwnjobbh5yobjWLZQoj/rojfqEC2I8OJpTXL4341GtVoNNhx6ZnyJxcM4M6W7i0XZXpfF0/6KmpXz4jRolGNjwU7/vwXhM2XeMlrXc8Pq2LrbH/F6lrDeDUS08Srf9VJ8yFevKdr27AitAKUOmjg0k1yLhJ54ZK2tAG8TV2n/QrbaKpk4tZNcGX40gLw7O46FdB0cXMjCwDd/hdAeVOnd4SL7UEN6yxvMU4wBwDvoaGPA4w16OdZRGd8ROv/aKwOmIlfUcXeCKHSNvscTPAeHDoSABria0WEaaD2EmPDxQcHHzAUV4TeCEdlXNviEImmyrOlRrs4QQbdNdupEbL9YJ357w0eSIoX7+ys9SviQEI8AWt2ZDD67TaR339x19ojNqEQBMKE2egY8JLrnfO/FDd3111R2XcxjfvsxN0CP3m7g6/xt6w/k+gB63ipkOGJyxw/RYE7jGokM3aPP9P7NSKjAtSYeS2BUL5Ir4zsffDDiRtu2yYR9GYrEnCfk+iCaa2YKMBbALhyDMedoAuFAl+ni6co2PQAuzk258D5jhDwiCVyRAYmAgDxxBwBJ3KY9uy1/fXBFG0i17KTobBVOjbbkb1/oH0K7FFLCE0FxseQp8rbx9+t32cWFgc4YQ0gpUwa8ROyPEBmjvksQQQ8S8C5bYnJrgvYzRdZL371+TTHY/ELVzaQ67UTQBbQ7ga2XtteY1SCjGUdIdkWwPfyl55RFT0KoWrGaBwi3xbCwTDkJtoytmP52VkAzrL2UMRqrhAXV6hH4ahK6dLwFBD8G+Aat3qWFU5VAcL3eW/3P52iYLcTBhQ6nhA3Tu6IhX9erCl1jDBplYgIueMcH7ne6v/Mt7ff85+8zUYkcCK3WdZMRi1K64Y111+t7XYTrRWBq3YJZaLHRzT6Me/NX++2rR30fibqT9kcCJO5AtWFWzfsSgaO717Rl6XxGokwaLesKkf1BNDt2TfwlN27gOnJndu++CBK2KqfSwy9mYzqJw9vvG5EnPv6ucXTjPVoQPVc7rC0pNRynM0liRGEDBxTgIfsAZbOP0DSHM3njivAJqQBICANU/as3CxxarMqsk27IC0A3dTmVZsXkf5FZf/Mp3z4RJXLaQPoFmte9YnDFMJ4ZTRFVeWp0KZ5/TWTmvoeVoFPAbiTvpLSshkxmqqqcjh8bOyFooYF+TmVmvpWqoQfdAhJcuDWoqKEsKKqEfmGcNLmHSBuO8+uuKWg4BCBVYqCQIoSOxpoLN5hFPoPl2DGh71WtPQAAAAASUVORK5CYII=",
}

/**
 * Normalizes an application executable name or display name to a canonical known app identifier.
 * Returns null if the application is not recognized.
 */
export function getCanonicalAppId(appName: string): string | null {
  if (!appName || !appName.trim()) return null
  const clean = appName.trim().toLowerCase()
  const base = clean.endsWith('.exe') ? clean.slice(0, -4) : clean

  // 1. Visual Studio Code
  if (
    base === 'code' ||
    base === 'vscode' ||
    base === 'vs code' ||
    base === 'visual studio code'
  ) {
    return 'vscode'
  }

  // 2. Google Antigravity
  if (
    base === 'antigravity' ||
    base === 'antigravity ide' ||
    base === 'google antigravity'
  ) {
    return 'antigravity'
  }

  // 3. Google Chrome
  if (
    base === 'chrome' ||
    base === 'google chrome'
  ) {
    return 'chrome'
  }

  // 4. Brave Browser
  if (
    base === 'brave' ||
    base === 'brave browser'
  ) {
    return 'brave'
  }

  // 5. VLC Media Player
  if (
    base === 'vlc' ||
    base === 'vlc media player'
  ) {
    return 'vlc'
  }

  // 6. File Explorer
  if (
    base === 'explorer' ||
    base === 'file explorer' ||
    base === 'windows explorer'
  ) {
    return 'explorer'
  }

  // 7. Snipping Tool
  if (
    base === 'snippingtool' ||
    base === 'snipping tool' ||
    base === 'screenclippinghost'
  ) {
    return 'snippingtool'
  }

  // 8. Daybit
  if (
    base === 'daybit' ||
    base === 'daybit-desktop' ||
    base === 'daybit desktop'
  ) {
    return 'daybit'
  }

  // 9. Figma
  if (base === 'figma') {
    return 'figma'
  }

  // 10. Slack
  if (base === 'slack') {
    return 'slack'
  }

  // 11. Notion
  if (base === 'notion') {
    return 'notion'
  }

  // 12. Telegram
  if (base === 'telegram') {
    return 'telegram'
  }

  return null
}

/**
 * Resolves a bundled icon data URL for a known application.
 * Returns null if the application is unknown.
 */
export function resolveKnownAppIcon(appName: string): string | null {
  const canonicalId = getCanonicalAppId(appName)
  if (!canonicalId) return null
  return KNOWN_APP_ICONS[canonicalId] ?? null
}
