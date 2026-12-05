namespace Gom.Web;

/// <summary>
/// A refusal as the page reads it: <c>{ "error": code }</c>. The page keeps a list of the codes and a sentence for each.
/// </summary>
public static class ApiErrors
{
    public static IResult Error(int status, string code) => Results.Json(new { error = code }, statusCode: status);

    /// <summary>The usual one: what was asked for makes no sense (400).</summary>
    public static IResult Error(string code) => Error(StatusCodes.Status400BadRequest, code);
}
